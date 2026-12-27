import { beforeEach, describe, expect, it, vi } from "vitest";

const isIpHashBlockedMock = vi.fn();
const enforcePowMock = vi.fn();
const enforceIpRateLimitMock = vi.fn();
const recordBetaFeedbackSubmissionMock = vi.fn();
const sendEmailWithRetryFallbackMock = vi.fn();

vi.mock("@/lib/security/ip-hash", () => ({
  hashClientIp: () => "hashed-ip-feedback",
}));

vi.mock("@/lib/operator/blocklist", () => ({
  isIpHashBlocked: (...args: unknown[]) => isIpHashBlockedMock(...args),
}));

vi.mock("@/lib/security/pow", () => ({
  enforcePow: (...args: unknown[]) => enforcePowMock(...args),
}));

vi.mock("@/lib/security/rate-limit", () => ({
  RATE_LIMITS: { betaFeedback: "betaFeedback" },
  enforceIpRateLimit: (...args: unknown[]) => enforceIpRateLimitMock(...args),
}));

vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => null,
}));

vi.mock("@/lib/operator/feedback", () => ({
  recordBetaFeedbackSubmission: (...args: unknown[]) =>
    recordBetaFeedbackSubmissionMock(...args),
}));

vi.mock("@/lib/email/delivery", () => ({
  sendEmailWithRetryFallback: (...args: unknown[]) =>
    sendEmailWithRetryFallbackMock(...args),
}));

import { POST } from "@/app/api/feedback/route";

describe("POST /api/feedback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isIpHashBlockedMock.mockResolvedValue(false);
    enforcePowMock.mockResolvedValue(null);
    enforceIpRateLimitMock.mockResolvedValue(null);
    recordBetaFeedbackSubmissionMock.mockResolvedValue(undefined);
    sendEmailWithRetryFallbackMock.mockResolvedValue({
      delivered: true,
      queuedForRetry: false,
    });
  });

  it("rejects blocked IP addresses with 403 before PoW or rate limiting", async () => {
    isIpHashBlockedMock.mockResolvedValueOnce(true);

    const req = new Request("http://localhost:3000/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category: "bug",
        message: "Something broke while uploading.",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(enforcePowMock).not.toHaveBeenCalled();
    expect(enforceIpRateLimitMock).not.toHaveBeenCalled();
    expect(recordBetaFeedbackSubmissionMock).not.toHaveBeenCalled();
    expect(sendEmailWithRetryFallbackMock).not.toHaveBeenCalled();
  });

  it("requires valid PoW before accepting feedback or sending email", async () => {
    enforcePowMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "POW_REQUIRED" }), {
        status: 428,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const req = new Request("http://localhost:3000/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category: "feature",
        message: "Please add another cool option.",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(428);
    expect(enforcePowMock).toHaveBeenCalledWith(req, "abuse_report");
    expect(recordBetaFeedbackSubmissionMock).not.toHaveBeenCalled();
    expect(sendEmailWithRetryFallbackMock).not.toHaveBeenCalled();
  });
});
