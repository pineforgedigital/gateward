import { describe, expect, it, vi } from "vitest";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import type { EmailMessage } from "@/lib/email/mailer";

const SAMPLE_MESSAGE: EmailMessage = {
  to: "recipient@example.com",
  subject: "Encrypted Transfer Notification",
  text: "You received a secure delivery.",
  html: "<p>You received a secure delivery.</p>",
};

describe("Non-OTP email retry fallback helper", () => {
  it("delivers immediately without enqueuing background retry on SMTP success", async () => {
    const sendFn = vi.fn(async () => undefined);
    const enqueueFn = vi.fn(async () => ({ id: "job-1" }));

    const result = await sendEmailWithRetryFallback(SAMPLE_MESSAGE, {
      sendFn,
      enqueueFn,
    });

    expect(result).toEqual({ delivered: true, queuedForRetry: false });
    expect(sendFn).toHaveBeenCalledTimes(1);
    expect(enqueueFn).not.toHaveBeenCalled();
  });

  it("enqueues bounded email.send background retry when immediate SMTP throws", async () => {
    const sendFn = vi.fn(async () => {
      throw new Error("ECONNREFUSED 127.0.0.1:1025");
    });
    const enqueueFn = vi.fn(async () => ({ id: "job-retry-1" }));

    const result = await sendEmailWithRetryFallback(SAMPLE_MESSAGE, {
      maxAttempts: 4,
      sendFn,
      enqueueFn,
    });

    expect(result).toEqual({ delivered: false, queuedForRetry: true });
    expect(enqueueFn).toHaveBeenCalledTimes(1);
    expect(enqueueFn).toHaveBeenCalledWith(
      "email.send",
      SAMPLE_MESSAGE,
      { maxAttempts: 4 },
    );
  });

  it("propagates error when both immediate SMTP and background enqueue fail", async () => {
    const sendFn = vi.fn(async () => {
      throw new Error("SMTP offline");
    });
    const enqueueFn = vi.fn(async () => {
      throw new Error("Postgres offline");
    });

    await expect(
      sendEmailWithRetryFallback(SAMPLE_MESSAGE, { sendFn, enqueueFn }),
    ).rejects.toThrow("Postgres offline");
  });

  it("refuses to enqueue background retry when body contains a transfer /d/<uuid># fragment key", async () => {
    const sendFn = vi.fn(async () => {
      throw new Error("SMTP offline");
    });
    const enqueueFn = vi.fn(async () => ({ id: "job-blocked" }));

    await expect(
      sendEmailWithRetryFallback(
        {
          to: "recipient@example.com",
          subject: "Transfer Link",
          text: "Open https://gateward.dev/d/11111111-2222-3333-4444-555555555555#secretKeyHere",
          html: "<p>Transfer</p>",
        },
        { sendFn, enqueueFn },
      ),
    ).rejects.toThrow(/transfer decryption link fragment/i);
    expect(enqueueFn).not.toHaveBeenCalled();
  });
});
