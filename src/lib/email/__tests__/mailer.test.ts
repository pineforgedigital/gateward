import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getEmailTransport,
  ResendApiEmailTransport,
  resolveResendApiConfig,
  sendEmail,
  type EmailMessage,
} from "@/lib/email/mailer";

const SAMPLE_MESSAGE: EmailMessage = {
  to: "recipient@example.com",
  subject: "Private link ready",
  text: "You received a private Gateward delivery.",
  html: "<p>You received a private Gateward delivery.</p>",
};

describe("Email mailer transport selection & Resend HTTPS API", () => {
  const originalResendKey = process.env.RESEND_API_KEY;
  const originalEmailFrom = process.env.EMAIL_FROM;
  const originalSmtpFrom = process.env.SMTP_FROM;
  const originalSmtpHost = process.env.SMTP_HOST;
  const originalSmtpPort = process.env.SMTP_PORT;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalResendKey;
    if (originalEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = originalEmailFrom;
    if (originalSmtpFrom === undefined) delete process.env.SMTP_FROM;
    else process.env.SMTP_FROM = originalSmtpFrom;
    if (originalSmtpHost === undefined) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = originalSmtpHost;
    if (originalSmtpPort === undefined) delete process.env.SMTP_PORT;
    else process.env.SMTP_PORT = originalSmtpPort;
  });

  it("resolves Resend API config with EMAIL_FROM > SMTP_FROM > default fallback", () => {
    expect(resolveResendApiConfig({})).toBeNull();
    expect(resolveResendApiConfig({ RESEND_API_KEY: "   " })).toBeNull();

    expect(
      resolveResendApiConfig({
        RESEND_API_KEY: "re_test_key_12345",
      }),
    ).toEqual({
      apiKey: "re_test_key_12345",
      from: "Gateward <noreply@gateward.dev>",
    });

    expect(
      resolveResendApiConfig({
        RESEND_API_KEY: "re_test_key_12345",
        SMTP_FROM: "Gateward SMTP <smtp@gateward.dev>",
      }),
    ).toEqual({
      apiKey: "re_test_key_12345",
      from: "Gateward SMTP <smtp@gateward.dev>",
    });

    expect(
      resolveResendApiConfig({
        RESEND_API_KEY: "re_test_key_12345",
        EMAIL_FROM: "Gateward Mail <mail@gateward.dev>",
        SMTP_FROM: "Gateward SMTP <smtp@gateward.dev>",
      }),
    ).toEqual({
      apiKey: "re_test_key_12345",
      from: "Gateward Mail <mail@gateward.dev>",
    });
  });

  it("sends via Resend HTTPS API when RESEND_API_KEY is set and caches transport", async () => {
    process.env.RESEND_API_KEY = "re_live_secret_token_999";
    process.env.EMAIL_FROM = "Gateward <mailer@gateward.dev>";

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: "email_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const t1 = getEmailTransport();
    const t2 = getEmailTransport();
    expect(t1).toBeInstanceOf(ResendApiEmailTransport);
    expect(t2).toBe(t1);

    await sendEmail(SAMPLE_MESSAGE);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      Authorization: "Bearer re_live_secret_token_999",
      "Content-Type": "application/json",
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual({
      from: "Gateward <mailer@gateward.dev>",
      to: ["recipient@example.com"],
      subject: SAMPLE_MESSAGE.subject,
      text: SAMPLE_MESSAGE.text,
      html: SAMPLE_MESSAGE.html,
    });
  });

  it("throws a generic HTTP status error on non-2xx Resend responses without leaking PII or key", async () => {
    process.env.RESEND_API_KEY = "re_secret_should_not_leak";
    process.env.EMAIL_FROM = "Gateward <mailer@gateward.dev>";

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          message: "recipient@example.com rejected by provider",
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );

    let thrownMessage = "";
    try {
      await sendEmail(SAMPLE_MESSAGE);
    } catch (error) {
      thrownMessage = error instanceof Error ? error.message : String(error);
    }

    expect(thrownMessage).toBe("Resend API email delivery failed (HTTP 422).");
    expect(thrownMessage).not.toContain(SAMPLE_MESSAGE.to);
    expect(thrownMessage).not.toContain("re_secret_should_not_leak");
    expect(thrownMessage).not.toContain(SAMPLE_MESSAGE.subject);
  });

  it("retries once on HTTP 429 rate-limit response from Resend and succeeds on second try", async () => {
    process.env.RESEND_API_KEY = "re_retry_test_key";
    process.env.EMAIL_FROM = "Gateward <mailer@gateward.dev>";

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Too many requests" }), {
          status: 429,
          headers: { "Retry-After": "0.01" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "email_retry_ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    await expect(sendEmail(SAMPLE_MESSAGE)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to SmtpEmailTransport when RESEND_API_KEY is unset", () => {
    delete process.env.RESEND_API_KEY;
    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = "1025";

    const transport = getEmailTransport();
    expect(transport).not.toBeInstanceOf(ResendApiEmailTransport);
  });
});
