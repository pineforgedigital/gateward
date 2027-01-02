import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  queryMock,
  withTransactionMock,
  insertGovernanceAuditEventMock,
  sendEmailMock,
  isEmailDeliveryConfiguredMock,
} = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
  sendEmailMock: vi.fn(),
  isEmailDeliveryConfiguredMock: vi.fn(() => true),
}));

vi.mock("@/lib/db", () => ({
  query: queryMock,
  withTransaction: withTransactionMock,
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: insertGovernanceAuditEventMock,
}));

vi.mock("@/lib/email/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/mailer")>();
  return {
    ...actual,
    sendEmail: sendEmailMock,
  };
});

vi.mock("@/lib/status/public-status", () => ({
  isEmailDeliveryConfigured: isEmailDeliveryConfiguredMock,
}));

import {
  createAccessCodeSchema,
  createOperatorAccessCode,
  evaluateSignupAutoCodeEligibility,
  normalizeAccessCode,
  redeemAccessCodeForUser,
  revokeOperatorAccessCode,
} from "@/lib/operator/access-codes";
import { renderWelcomeAccountEmail } from "@/lib/email/templates";
import { runOperatorEmailDiagnosticCheck } from "@/lib/operator/announcements";
import {
  listOperatorBetaFeedback,
  operatorFeedbackQuerySchema,
  recordBetaFeedbackSubmission,
  updateOperatorBetaFeedback,
} from "@/lib/operator/feedback";

describe("Automatic signup access codes", () => {
  it("enforces master switch, enable flag, org-invite skip, and audience rules", () => {
    const base = {
      accessCodesEnabled: true,
      signupAutoCodeEnabled: true,
      signupAutoCodeAudience: "beta_only" as const,
      signupAutoCodeAllowedDomains: ["cpafirm.com"],
      signupAutoCodeSkipOrgInvites: true,
    };

    expect(
      evaluateSignupAutoCodeEligibility({
        settings: { ...base, accessCodesEnabled: false },
        email: "a@cpafirm.com",
        signedUpDuringBeta: true,
        joinedOrganization: false,
      }),
    ).toEqual({ eligible: false, reason: "master_switch_off" });

    expect(
      evaluateSignupAutoCodeEligibility({
        settings: { ...base, signupAutoCodeEnabled: false },
        email: "a@cpafirm.com",
        signedUpDuringBeta: true,
        joinedOrganization: false,
      }),
    ).toEqual({ eligible: false, reason: "feature_disabled" });

    expect(
      evaluateSignupAutoCodeEligibility({
        settings: base,
        email: "a@cpafirm.com",
        signedUpDuringBeta: true,
        joinedOrganization: true,
      }),
    ).toEqual({ eligible: false, reason: "org_invite_skipped" });

    expect(
      evaluateSignupAutoCodeEligibility({
        settings: base,
        email: "a@gmail.com",
        signedUpDuringBeta: false,
        joinedOrganization: false,
      }),
    ).toEqual({ eligible: false, reason: "not_beta_signup" });

    expect(
      evaluateSignupAutoCodeEligibility({
        settings: { ...base, signupAutoCodeAudience: "allowed_domains" },
        email: "a@other.com",
        signedUpDuringBeta: true,
        joinedOrganization: false,
      }),
    ).toEqual({ eligible: false, reason: "domain_not_allowed" });

    expect(
      evaluateSignupAutoCodeEligibility({
        settings: { ...base, signupAutoCodeAudience: "allowed_domains" },
        email: "CPA@cpafirm.com",
        signedUpDuringBeta: false,
        joinedOrganization: false,
      }),
    ).toEqual({ eligible: true });

    expect(
      evaluateSignupAutoCodeEligibility({
        settings: { ...base, signupAutoCodeAudience: "all_signups" },
        email: "anyone@example.com",
        signedUpDuringBeta: false,
        joinedOrganization: false,
      }),
    ).toEqual({ eligible: true });
  });

  it("rejects redeeming a code locked to another user ID with 403", async () => {
    const lockClientQuery = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000999",
          code: "BETA-LOCKED12",
          label: "Auto signup (Pro · 7d)",
          plan_tier: "pro",
          duration_days: 7,
          max_redemptions: 1,
          redemption_count: 0,
          expires_at: null,
          revoked_at: null,
          assigned_user_id: "00000000-0000-4000-8000-0000000000aa",
        },
      ],
    });
    withTransactionMock.mockImplementationOnce(
      async (
        fn: (client: { query: typeof lockClientQuery }) => Promise<unknown>,
      ) => fn({ query: lockClientQuery }),
    );

    await expect(
      redeemAccessCodeForUser({
        code: "BETA-LOCKED12",
        userId: "00000000-0000-4000-8000-0000000000bb",
        ipHash: "iphash",
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("includes single-use trial code and Billing link inside welcome email", () => {
    const msg = renderWelcomeAccountEmail({
      to: "newuser@example.com",
      firstName: "Sam",
      workspaceUrl: "https://gateward.dev/app",
      helpUrl: "https://gateward.dev/help",
      trialCode: {
        code: "BETA-7F3A9C12",
        planTier: "pro",
        durationDays: 7,
        expiresAt: "2027-01-16T00:00:00.000Z",
        redeemUrl: "https://gateward.dev/app/billing?code=BETA-7F3A9C12",
      },
    });
    expect(msg.html).toContain("BETA-7F3A9C12");
    expect(msg.html).toContain("7-day Pro trial code");
    expect(msg.html).toContain(
      "https://gateward.dev/app/billing?code=BETA-7F3A9C12",
    );
    expect(msg.text).toContain("BETA-7F3A9C12");
    expect(msg.text).toContain(
      "https://gateward.dev/app/billing?code=BETA-7F3A9C12",
    );
  });
});

describe("Sentinel Feedback Inbox, Partner Access Codes & Email Diagnostics", () => {
  beforeEach(() => {
    queryMock.mockReset();
    withTransactionMock.mockReset();
    insertGovernanceAuditEventMock.mockReset();
    sendEmailMock.mockReset();
    isEmailDeliveryConfiguredMock.mockReturnValue(true);

    insertGovernanceAuditEventMock.mockResolvedValue({
      id: "gov-1",
      seq: 1,
      eventHash: "abc",
    });
  });

  it("records, lists, and triages Beta Feedback cleanly (with graceful 42P01 fallback)", async () => {
    process.env.DATABASE_URL = "postgres://local/test";

    queryMock.mockRejectedValueOnce({ code: "42P01" });
    const skipped = await recordBetaFeedbackSubmission({
      category: "feature",
      rating: 5,
      message: "Would love a mobile camera upload button.",
      replyEmail: "cpa@example.com",
      userId: null,
      planTier: "free",
      pagePath: "/app",
    });
    expect(skipped).toBeNull();

    queryMock.mockRejectedValueOnce({ code: "42P01" });
    const missingList = await listOperatorBetaFeedback();
    expect(missingList.migration_required).toBe(true);
    expect(missingList.items).toEqual([]);

    const parsedFeedbackQuery = operatorFeedbackQuerySchema.parse({
      category: "early_access",
      q: "  firm@example.com ",
    });
    expect(parsedFeedbackQuery.category).toBe("early_access");
    expect(parsedFeedbackQuery.q).toBe("firm@example.com");

    const clientQueryMock = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000010",
          category: "bug",
          rating: 4,
          message: "Popup text wrapped narrowly.",
          reply_email: "tester@example.com",
          user_id: "00000000-0000-4000-8000-000000000020",
          plan_tier: "free",
          page_path: "/app/send",
          status: "planned",
          operator_note: "Fix shipping next release",
          reviewed_at: new Date("2026-12-15T12:00:00.000Z"),
          created_at: new Date("2026-12-15T11:00:00.000Z"),
        },
      ],
    });
    withTransactionMock.mockImplementation(
      async (fn: (client: { query: typeof clientQueryMock }) => Promise<unknown>) =>
        fn({ query: clientQueryMock }),
    );

    const updated = await updateOperatorBetaFeedback({
      feedbackId: "00000000-0000-4000-8000-000000000010",
      status: "planned",
      operatorNote: "Fix shipping next release",
      operatorUserId: "00000000-0000-4000-8000-000000000001",
      ipHash: "iphash",
    });
    expect(updated.status).toBe("planned");
    expect(updated.operator_note).toBe("Fix shipping next release");
    expect(insertGovernanceAuditEventMock).toHaveBeenCalledTimes(1);
  });

  it("normalizes, validates, creates, redeems, prevents duplicate redemption, and revokes access codes", async () => {
    expect(normalizeAccessCode("  tax season 2027 ")).toBe("TAX-SEASON-2027");

    const parsed = createAccessCodeSchema.safeParse({
      code: "cpa pilot 90",
      label: "Local CPA Tax Pilot",
      plan_tier: "team",
      duration_days: 90,
      max_redemptions: 15,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.code).toBe("CPA-PILOT-90");
    }

    const createClientQuery = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000101",
          code: "CPA-PILOT-90",
          label: "Local CPA Tax Pilot",
          plan_tier: "team",
          duration_days: 90,
          max_redemptions: 15,
          redemption_count: 0,
          expires_at: null,
          revoked_at: null,
          created_at: new Date("2026-12-15T12:00:00.000Z"),
        },
      ],
    });
    withTransactionMock.mockImplementationOnce(
      async (
        fn: (client: { query: typeof createClientQuery }) => Promise<unknown>,
      ) => fn({ query: createClientQuery }),
    );

    const created = await createOperatorAccessCode({
      code: "CPA-PILOT-90",
      label: "Local CPA Tax Pilot",
      planTier: "team",
      durationDays: 90,
      maxRedemptions: 15,
      expiresAt: null,
      operatorUserId: "00000000-0000-4000-8000-000000000001",
      ipHash: "iphash",
    });
    expect(created.code).toBe("CPA-PILOT-90");

    // Redeem success
    const redeemClientQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: "00000000-0000-4000-8000-000000000101",
            code: "CPA-PILOT-90",
            label: "Local CPA Tax Pilot",
            plan_tier: "team",
            duration_days: 90,
            max_redemptions: 15,
            redemption_count: 0,
            expires_at: null,
            revoked_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // no prior redemption
      .mockResolvedValueOnce({
        rows: [
          {
            id: "00000000-0000-4000-8000-000000000050",
            email: "cpa@example.com",
            plan_tier: "free",
            plan_override_tier: null,
            plan_override_expires_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // insert redemption
      .mockResolvedValueOnce({ rows: [] }) // increment redemption_count
      .mockResolvedValueOnce({
        rows: [
          {
            email: "cpa@example.com",
            plan_tier: "free",
            plan_override_tier: "team",
            plan_override_expires_at: new Date(Date.now() + 90 * 86_400_000),
          },
        ],
      });

    withTransactionMock.mockImplementationOnce(
      async (
        fn: (client: { query: typeof redeemClientQuery }) => Promise<unknown>,
      ) => fn({ query: redeemClientQuery }),
    );

    const redemption = await redeemAccessCodeForUser({
      code: "cpa-pilot-90",
      userId: "00000000-0000-4000-8000-000000000050",
      ipHash: "iphash",
    });
    expect(redemption.granted_tier).toBe("team");
    expect(redemption.effective_plan_tier).toBe("team");

    // Duplicate redemption throws 409
    const dupQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: "00000000-0000-4000-8000-000000000101",
            code: "CPA-PILOT-90",
            label: "Local CPA Tax Pilot",
            plan_tier: "team",
            duration_days: 90,
            max_redemptions: 15,
            redemption_count: 1,
            expires_at: null,
            revoked_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ id: "existing-redemption" }] });

    withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: typeof dupQuery }) => Promise<unknown>) =>
        fn({ query: dupQuery }),
    );

    await expect(
      redeemAccessCodeForUser({
        code: "CPA-PILOT-90",
        userId: "00000000-0000-4000-8000-000000000050",
        ipHash: "iphash",
      }),
    ).rejects.toThrow("already redeemed");

    // Blocks downgrading a paying Team user with a Pro access code
    const downgradeQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: "00000000-0000-4000-8000-000000000102",
            code: "PRO-TRIAL-30",
            label: "Pro Trial",
            plan_tier: "pro",
            duration_days: 30,
            max_redemptions: 15,
            redemption_count: 0,
            expires_at: null,
            revoked_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // no prior redemption
      .mockResolvedValueOnce({
        rows: [
          {
            id: "00000000-0000-4000-8000-000000000051",
            email: "team@example.com",
            plan_tier: "team",
            plan_override_tier: null,
            plan_override_expires_at: null,
          },
        ],
      });

    withTransactionMock.mockImplementationOnce(
      async (
        fn: (client: { query: typeof downgradeQuery }) => Promise<unknown>,
      ) => fn({ query: downgradeQuery }),
    );

    await expect(
      redeemAccessCodeForUser({
        code: "PRO-TRIAL-30",
        userId: "00000000-0000-4000-8000-000000000051",
        ipHash: "iphash",
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Revoke code
    const revokeQuery = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000101",
          code: "CPA-PILOT-90",
          label: "Local CPA Tax Pilot",
          plan_tier: "team",
          duration_days: 90,
          max_redemptions: 15,
          redemption_count: 1,
          expires_at: null,
          revoked_at: new Date("2026-12-15T13:00:00.000Z"),
          created_at: new Date("2026-12-15T12:00:00.000Z"),
        },
      ],
    });
    withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: typeof revokeQuery }) => Promise<unknown>) =>
        fn({ query: revokeQuery }),
    );
    const revoked = await revokeOperatorAccessCode({
      codeId: "00000000-0000-4000-8000-000000000101",
      operatorUserId: "00000000-0000-4000-8000-000000000001",
      ipHash: "iphash",
    });
    expect(revoked.revoked_at).toBeTruthy();
  });

  it("runs Sentinel email transport diagnostic check and reports latency or error", async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            queue_pending: 0,
            queue_failed: 0,
            queue_dead_letter: 0,
            queue_completed_24h: 4,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            queue_pending: 0,
            queue_failed: 0,
            queue_dead_letter: 0,
            queue_completed_24h: 4,
          },
        ],
      });
    sendEmailMock.mockResolvedValueOnce(undefined);

    const okDiag = await runOperatorEmailDiagnosticCheck("OPS@gateward.dev");
    expect(okDiag.delivered).toBe(true);
    expect(okDiag.latency_ms).toBeGreaterThanOrEqual(1);
    expect(okDiag.error).toBeNull();
    expect(okDiag.diagnostics.queue_completed_24h).toBe(4);
  });
});
