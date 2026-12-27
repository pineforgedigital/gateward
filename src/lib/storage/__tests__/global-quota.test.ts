import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  enqueueSentinelAlertMock: vi.fn(),
  dispatchPendingSentinelAlertsMock: vi.fn(),
  isSentinelWebhookConfiguredMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
}));

vi.mock("@/lib/sentinel/repository", () => ({
  enqueueSentinelAlert: mocks.enqueueSentinelAlertMock,
}));

vi.mock("@/lib/sentinel/alerts", () => ({
  dispatchPendingSentinelAlerts: mocks.dispatchPendingSentinelAlertsMock,
  isSentinelWebhookConfigured: mocks.isSentinelWebhookConfiguredMock,
}));

import { GET as getSecurityTxt } from "@/app/api/well-known/security-txt/route";
import {
  checkGlobalManagedStorageQuota,
  DEFAULT_OPEN_BETA_GLOBAL_STORAGE_CAP_BYTES,
  GLOBAL_STORAGE_CAP_ERROR_MESSAGE,
  resolveGlobalStorageCapBytes,
} from "@/lib/storage/global-quota";

describe("Global managed R2 storage circuit breaker & security.txt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enqueueSentinelAlertMock.mockResolvedValue({ enqueued: true });
    mocks.dispatchPendingSentinelAlertsMock.mockResolvedValue({
      claimed: 2,
      sent: 2,
      retried: 0,
      failed: 0,
      degradedEmail: false,
    });
    mocks.isSentinelWebhookConfiguredMock.mockReturnValue(false);
  });

  describe("resolveGlobalStorageCapBytes", () => {
    it("returns null in non-production by default and 9 GiB in production Open Beta", () => {
      expect(
        resolveGlobalStorageCapBytes({
          NODE_ENV: "development",
        }),
      ).toBeNull();

      expect(
        resolveGlobalStorageCapBytes({
          NODE_ENV: "production",
          BILLING_OPEN_BETA_MODE: "true",
        }),
      ).toBe(DEFAULT_OPEN_BETA_GLOBAL_STORAGE_CAP_BYTES);

      expect(
        resolveGlobalStorageCapBytes({
          NODE_ENV: "production",
          BILLING_OPEN_BETA_MODE: "false",
          ENABLE_DEV_BILLING_SIMULATOR: "false",
          STRIPE_SECRET_KEY: "sk_live_x",
          STRIPE_PRICE_PRO: "price_pro",
          STRIPE_PRICE_TEAM: "price_team",
        }),
      ).toBeNull();
    });

    it("honors explicit MAX_GLOBAL_STORAGE_BYTES and explicit disable tokens", () => {
      expect(
        resolveGlobalStorageCapBytes({
          NODE_ENV: "production",
          MAX_GLOBAL_STORAGE_BYTES: "5368709120",
        }),
      ).toBe(5_368_709_120);

      for (const disableToken of ["0", "off", "false", "unlimited"]) {
        expect(
          resolveGlobalStorageCapBytes({
            NODE_ENV: "production",
            BILLING_OPEN_BETA_MODE: "true",
            MAX_GLOBAL_STORAGE_BYTES: disableToken,
          }),
        ).toBeNull();
      }
    });
  });

  describe("checkGlobalManagedStorageQuota", () => {
    it("bypasses DB query completely for BYOS organization transfers", async () => {
      const result = await checkGlobalManagedStorageQuota({
        additionalBytes: 5 * 1024 * 1024 * 1024,
        storageOrgId: "11111111-1111-4111-8111-111111111111",
        routeKey: "POST /api/transfers/init",
        env: {
          NODE_ENV: "production",
          BILLING_OPEN_BETA_MODE: "true",
          MAX_GLOBAL_STORAGE_BYTES: "1024",
        },
      });

      expect(result.allowed).toBe(true);
      expect(mocks.queryMock).not.toHaveBeenCalled();
    });

    it("permits managed upload when active usage plus requested upload stays within cap", async () => {
      mocks.queryMock.mockResolvedValueOnce({
        rows: [{ managed_bytes: "1000" }],
      });

      const result = await checkGlobalManagedStorageQuota({
        additionalBytes: 500,
        storageOrgId: null,
        routeKey: "POST /api/transfers/init",
        env: {
          NODE_ENV: "production",
          MAX_GLOBAL_STORAGE_BYTES: "2000",
        },
      });

      expect(result.allowed).toBe(true);
      expect(mocks.enqueueSentinelAlertMock).not.toHaveBeenCalled();
      const sql = String(mocks.queryMock.mock.calls[0]?.[0] ?? "");
      expect(sql).not.toContain("pg_advisory_xact_lock");
    });

    it("acquires pg_advisory_xact_lock in a separate statement before reading managed_bytes when a transactional client is passed", async () => {
      const fakeClientQuery = vi
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [{ managed_bytes: "1000" }],
        });

      const result = await checkGlobalManagedStorageQuota({
        additionalBytes: 500,
        storageOrgId: null,
        routeKey: "POST /api/transfers/init",
        client: { query: fakeClientQuery },
        env: {
          NODE_ENV: "production",
          MAX_GLOBAL_STORAGE_BYTES: "2000",
        },
      });

      expect(result.allowed).toBe(true);
      expect(mocks.queryMock).not.toHaveBeenCalled();
      expect(fakeClientQuery).toHaveBeenCalledTimes(2);
      const lockSql = String(fakeClientQuery.mock.calls[0]?.[0] ?? "");
      const usageSql = String(fakeClientQuery.mock.calls[1]?.[0] ?? "");
      expect(lockSql).toContain(
        "pg_advisory_xact_lock(hashtextextended('gateward:global-storage-quota', 0))",
      );
      expect(usageSql).toContain("managed_bytes");
      expect(usageSql).not.toContain("pg_advisory_xact_lock");
    });

    it("ensures every API route caller passes a transactional client to checkGlobalManagedStorageQuota", () => {
      const callers = [
        "src/app/api/transfers/init/route.ts",
        "src/app/api/transfers/contact-drop/init/route.ts",
        "src/app/api/dropboxes/[id]/init/route.ts",
        "src/app/api/rooms/[id]/items/init/route.ts",
      ];
      for (const rel of callers) {
        const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
        const match = /checkGlobalManagedStorageQuota\(\{[\s\S]*?\}\)/.exec(src);
        expect(match, `${rel} should invoke checkGlobalManagedStorageQuota`).not.toBeNull();
        expect(
          match?.[0],
          `${rel} must pass transactional \`client\` so pg_advisory_xact_lock serializes concurrent uploads`,
        ).toMatch(/\bclient\b/);
      }
    });

    it("blocks with HTTP 503, Retry-After 300, and dispatches critical Sentinel alert when cap is exceeded", async () => {
      const fakeClientQuery = vi
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [{ managed_bytes: "1800" }],
        });
      mocks.isSentinelWebhookConfiguredMock.mockReturnValue(true);

      const result = await checkGlobalManagedStorageQuota({
        additionalBytes: 400,
        storageOrgId: null,
        routeKey: "POST /api/dropboxes/[id]/init",
        client: { query: fakeClientQuery },
        env: {
          NODE_ENV: "production",
          MAX_GLOBAL_STORAGE_BYTES: "2000",
        },
      });

      expect(result.allowed).toBe(false);
      if (result.allowed) {
        throw new Error("Expected cap breach response");
      }

      expect(result.activeBytes).toBe(1800);
      expect(result.capBytes).toBe(2000);
      expect(result.errorMessage).toBe(GLOBAL_STORAGE_CAP_ERROR_MESSAGE);
      expect(result.response.status).toBe(503);
      expect(result.response.headers.get("Retry-After")).toBe("300");

      const body = (await result.response.json()) as {
        error: string;
        code: string;
      };
      expect(body.code).toBe("GLOBAL_STORAGE_CAP_REACHED");
      expect(body.error).toBe(GLOBAL_STORAGE_CAP_ERROR_MESSAGE);

      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(mocks.enqueueSentinelAlertMock).toHaveBeenCalledTimes(3);
      expect(mocks.enqueueSentinelAlertMock).toHaveBeenCalledWith(
        expect.objectContaining({
          channel: "email",
          severity: "critical",
          dedupeKey: "storage:global_cap_reached:email",
        }),
      );
      expect(mocks.dispatchPendingSentinelAlertsMock).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 5 }),
      );
    });
  });

  describe("GET /api/well-known/security-txt", () => {
    it("returns a valid RFC 9116 plain-text security.txt document", async () => {
      const prevUrl = process.env.NEXT_PUBLIC_APP_URL;
      process.env.NEXT_PUBLIC_APP_URL = "https://gateward.dev";

      try {
        const res = await getSecurityTxt();
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe(
          "text/plain; charset=utf-8",
        );

        const text = await res.text();
        expect(text).toContain("Contact: mailto:security@gateward.dev");
        expect(text).toContain("Preferred-Languages: en");
        expect(text).toContain(
          "Canonical: https://gateward.dev/.well-known/security.txt",
        );
        expect(text).toContain("Policy: https://gateward.dev/security");

        const expiresMatch = /^Expires:\s*(.+)$/m.exec(text);
        const expiresValue = expiresMatch?.[1];
        expect(expiresValue).toBeTruthy();
        const expiresMs = Date.parse(expiresValue ?? "");
        expect(expiresMs).toBeGreaterThan(Date.now() + 170 * 86_400_000);
      } finally {
        if (prevUrl === undefined) {
          delete process.env.NEXT_PUBLIC_APP_URL;
        } else {
          process.env.NEXT_PUBLIC_APP_URL = prevUrl;
        }
      }
    });
  });
});
