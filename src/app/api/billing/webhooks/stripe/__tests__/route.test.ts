import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signStripeWebhookPayload } from "@/lib/billing/stripe-signature";

const txQueryMock = vi.fn();
const auditMock = vi.fn().mockResolvedValue(undefined);

vi.mock("@/lib/security/rate-limit", () => ({
  RATE_LIMITS: { developerManage: "developerManage" },
  enforceIpRateLimit: async () => null,
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: (...args: unknown[]) => auditMock(...args),
}));

vi.mock("@/lib/db", () => ({
  withTransaction: async (
    fn: (client: { query: typeof txQueryMock }) => Promise<unknown>,
  ) => fn({ query: txQueryMock }),
}));

import { POST } from "@/app/api/billing/webhooks/stripe/route";

const TRACKED_ENV = [
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_PRICE_PRO",
  "STRIPE_PRICE_PRO_ANNUAL",
  "STRIPE_PRICE_TEAM",
  "STRIPE_PRICE_TEAM_ANNUAL",
  "STRIPE_PRICE_TEAM_EXTRA_SEAT",
  "STRIPE_PRICE_TEAM_EXTRA_SEAT_ANNUAL",
  "IP_HASH_PEPPER",
] as const;

const USER_ID = "00000000-0000-4000-8000-000000000001";

describe("POST /api/billing/webhooks/stripe", () => {
  const savedEnv: Partial<Record<(typeof TRACKED_ENV)[number], string>> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    for (const k of TRACKED_ENV) {
      savedEnv[k] = process.env[k];
    }
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_123456";
    process.env.STRIPE_PRICE_PRO = "price_pro_monthly";
    process.env.STRIPE_PRICE_PRO_ANNUAL = "price_pro_annual";
    process.env.STRIPE_PRICE_TEAM = "price_team_monthly";
    process.env.STRIPE_PRICE_TEAM_ANNUAL = "price_team_annual";
    process.env.STRIPE_PRICE_TEAM_EXTRA_SEAT = "price_team_extra_monthly";
    process.env.STRIPE_PRICE_TEAM_EXTRA_SEAT_ANNUAL = "price_team_extra_annual";
    process.env.IP_HASH_PEPPER = "test-pepper-000000000000000000000000";
  });

  afterEach(() => {
    for (const k of TRACKED_ENV) {
      const val = savedEnv[k];
      if (val === undefined) delete process.env[k];
      else process.env[k] = val;
    }
  });

  it("rejects invalid Stripe signatures with 400", async () => {
    const req = new Request("https://gateward.dev/api/billing/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "t=1700000000,v1=" + "0".repeat(64) },
      body: JSON.stringify({
        id: "evt_bad",
        type: "checkout.session.completed",
        data: { object: {} },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(txQueryMock).not.toHaveBeenCalled();
  });

  it("handles duplicate webhook deliveries idempotently", async () => {
    const rawBody = JSON.stringify({
      id: "evt_dup_1",
      type: "checkout.session.completed",
      data: { object: { id: "cs_1" } },
    });
    const signed = await signStripeWebhookPayload(
      process.env.STRIPE_WEBHOOK_SECRET!,
      rawBody,
    );
    txQueryMock.mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const req = new Request("https://gateward.dev/api/billing/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": signed.header },
      body: rawBody,
    });
    const res = await POST(req);
    const json = (await res.json()) as { duplicate?: boolean; handled?: boolean };
    expect(res.status).toBe(200);
    expect(json.duplicate).toBe(true);
    expect(json.handled).toBe(false);
  });

  it("applies checkout.session.completed team tier and extra seats", async () => {
    const rawBody = JSON.stringify({
      id: "evt_checkout_team",
      type: "checkout.session.completed",
      data: {
        object: {
          client_reference_id: USER_ID,
          customer: "cus_123",
          subscription: "sub_123",
          payment_status: "paid",
          metadata: {
            gateward_user_id: USER_ID,
            target_tier: "team",
            extra_seats: "4",
          },
        },
      },
    });
    const signed = await signStripeWebhookPayload(
      process.env.STRIPE_WEBHOOK_SECRET!,
      rawBody,
    );
    txQueryMock
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ event_id: "evt_checkout_team" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: USER_ID,
            plan_tier: "free",
            billing_customer_id: null,
            billing_subscription_id: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const req = new Request("https://gateward.dev/api/billing/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": signed.header },
      body: rawBody,
    });
    const res = await POST(req);
    const json = (await res.json()) as { handled?: boolean };
    expect(res.status).toBe(200);
    expect(json.handled).toBe(true);

    const updateCall = txQueryMock.mock.calls[2];
    expect(updateCall?.[1]).toEqual([USER_ID, "team", "cus_123", "sub_123", 4]);
  });

  it("updates annual plan tier and extra seats on customer.subscription.updated", async () => {
    const rawBody = JSON.stringify({
      id: "evt_sub_updated",
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_123",
          customer: "cus_123",
          status: "active",
          items: {
            data: [
              { price: { id: "price_team_extra_annual" }, quantity: 3 },
              { price: { id: "price_team_annual" }, quantity: 1 },
            ],
          },
          metadata: {},
        },
      },
    });
    const signed = await signStripeWebhookPayload(
      process.env.STRIPE_WEBHOOK_SECRET!,
      rawBody,
    );
    txQueryMock
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ event_id: "evt_sub_updated" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: USER_ID,
            plan_tier: "pro",
            billing_customer_id: "cus_123",
            billing_subscription_id: "sub_123",
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const req = new Request("https://gateward.dev/api/billing/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": signed.header },
      body: rawBody,
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(txQueryMock.mock.calls[2]?.[1]).toEqual([
      USER_ID,
      "team",
      "cus_123",
      "sub_123",
      3,
    ]);
  });

  it("resets extra_team_seats to 0 when extra-seat subscription item is removed even if metadata still has old count", async () => {
    const rawBody = JSON.stringify({
      id: "evt_sub_updated_removed_seats",
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_123",
          customer: "cus_123",
          status: "active",
          items: {
            data: [{ price: { id: "price_team_monthly" }, quantity: 1 }],
          },
          metadata: { extra_seats: "3" },
        },
      },
    });
    const signed = await signStripeWebhookPayload(
      process.env.STRIPE_WEBHOOK_SECRET!,
      rawBody,
    );
    txQueryMock
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ event_id: "evt_sub_updated_removed_seats" }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: USER_ID,
            plan_tier: "team",
            billing_customer_id: "cus_123",
            billing_subscription_id: "sub_123",
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const req = new Request("https://gateward.dev/api/billing/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": signed.header },
      body: rawBody,
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(txQueryMock.mock.calls[2]?.[1]).toEqual([
      USER_ID,
      "team",
      "cus_123",
      "sub_123",
      0,
    ]);
  });

  it("resets user to free with 0 extra seats on customer.subscription.deleted", async () => {
    const rawBody = JSON.stringify({
      id: "evt_sub_deleted",
      type: "customer.subscription.deleted",
      data: {
        object: {
          id: "sub_123",
          customer: "cus_123",
          metadata: {},
        },
      },
    });
    const signed = await signStripeWebhookPayload(
      process.env.STRIPE_WEBHOOK_SECRET!,
      rawBody,
    );
    txQueryMock
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ event_id: "evt_sub_deleted" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: USER_ID,
            plan_tier: "team",
            billing_customer_id: "cus_123",
            billing_subscription_id: "sub_123",
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const req = new Request("https://gateward.dev/api/billing/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": signed.header },
      body: rawBody,
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const updateSql = String(txQueryMock.mock.calls[2]?.[0]);
    expect(updateSql).toContain("plan_tier = 'free'");
    expect(updateSql).toContain("extra_team_seats = 0");
  });
});
