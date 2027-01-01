import { createHash } from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export interface EmailTransport {
  send(message: EmailMessage): Promise<void>;
}

export interface ResendApiConfig {
  readonly apiKey: string;
  readonly from: string;
}

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly requireTLS: boolean;
  readonly user: string | null;
  readonly pass: string | null;
  readonly from: string;
}

const DEFAULT_EMAIL_FROM = "Gateward <noreply@gateward.dev>";
const RESEND_EMAILS_ENDPOINT = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 15_000;
export const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
export const SMTP_GREETING_TIMEOUT_MS = 10_000;
export const SMTP_SOCKET_TIMEOUT_MS = 15_000;
const MAX_EMAIL_SUBJECT_CHARS = 300;

/**
 * Strips CR/LF and ASCII control characters from dynamic email subjects
 * to prevent SMTP/API header injection or malformed header folding (C1-L1).
 */
export function sanitizeEmailSubject(raw: string): string {
  return raw
    .replace(/[\r\n\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_EMAIL_SUBJECT_CHARS);
}

export function resolveResendApiConfig(
  env: Record<string, string | undefined> = process.env,
): ResendApiConfig | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }
  const from =
    env.EMAIL_FROM?.trim() || env.SMTP_FROM?.trim() || DEFAULT_EMAIL_FROM;
  return { apiKey, from };
}

function isLoopbackSmtpHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return lower === "127.0.0.1" || lower === "localhost" || lower === "::1";
}

export function resolveSmtpConfig(
  env: Record<string, string | undefined> = process.env,
): SmtpConfig {
  const host = env.SMTP_HOST?.trim() || "127.0.0.1";
  const rawPort = env.SMTP_PORT?.trim();
  const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : 1025;
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 1025;
  const rawSecure = env.SMTP_SECURE?.trim().toLowerCase();
  const secure = rawSecure !== undefined ? rawSecure === "true" : port === 465;
  const requireTLS = !secure && port === 587 && !isLoopbackSmtpHost(host);
  const user = env.SMTP_USER?.trim() || null;
  const pass = env.SMTP_PASS?.trim() || null;
  const from = env.SMTP_FROM?.trim() || DEFAULT_EMAIL_FROM;

  return {
    host,
    port,
    secure,
    requireTLS,
    user,
    pass,
    from,
  };
}

export class ResendApiEmailTransport implements EmailTransport {
  private readonly apiKey: string;
  private readonly fromAddress: string;

  constructor(config: ResendApiConfig) {
    this.apiKey = config.apiKey;
    this.fromAddress = config.from;
  }

  async send(message: EmailMessage): Promise<void> {
    const payload = JSON.stringify({
      from: this.fromAddress,
      to: [message.to],
      subject: sanitizeEmailSubject(message.subject),
      text: message.text,
      html: message.html,
    });

    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const response = await fetch(RESEND_EMAILS_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: payload,
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      });

      const retryAfterRaw = response.headers?.get?.("retry-after") ?? null;
      await response.body?.cancel().catch(() => undefined);

      if (response.ok) {
        return;
      }

      const isTransient = response.status === 429 || response.status >= 500;
      if (isTransient && attempt < maxAttempts) {
        const parsedSeconds = retryAfterRaw
          ? Number.parseFloat(retryAfterRaw)
          : Number.NaN;
        const delayMs =
          Number.isFinite(parsedSeconds) && parsedSeconds > 0
            ? Math.min(Math.round(parsedSeconds * 1000), 1500)
            : 650;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      throw new Error(
        `Resend API email delivery failed (HTTP ${response.status}).`,
      );
    }
  }
}

class SmtpEmailTransport implements EmailTransport {
  private readonly transporter: Transporter;
  private readonly fromAddress: string;

  constructor(config: SmtpConfig) {
    this.fromAddress = config.from;
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
      greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
      ...(config.requireTLS ? { requireTLS: true } : {}),
      ...(config.user && config.pass
        ? { auth: { user: config.user, pass: config.pass } }
        : {}),
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.fromAddress,
      to: message.to,
      subject: sanitizeEmailSubject(message.subject),
      text: message.text,
      html: message.html,
    });
  }
}

let cachedTransport: EmailTransport | null = null;
let cachedConfigKey: string | null = null;

/**
 * Returns the configured email transport: Resend HTTPS API when RESEND_API_KEY
 * is set, falling back to provider-agnostic SMTP (e.g., Mailpit in local dev).
 */
export function getEmailTransport(
  env: Record<string, string | undefined> = process.env,
): EmailTransport {
  const resendConfig = resolveResendApiConfig(env);
  if (resendConfig) {
    const apiKeyDigest = createHash("sha256")
      .update(resendConfig.apiKey)
      .digest("hex");
    const key = `resend:${apiKeyDigest}:${resendConfig.from}`;
    if (!cachedTransport || cachedConfigKey !== key) {
      cachedTransport = new ResendApiEmailTransport(resendConfig);
      cachedConfigKey = key;
    }
    return cachedTransport;
  }

  const config = resolveSmtpConfig(env);
  const passDigest = createHash("sha256")
    .update(config.pass ?? "")
    .digest("hex");
  const key = `smtp:${config.host}:${config.port}:${config.secure}:${config.requireTLS}:${config.user ?? ""}:${passDigest}:${config.from}`;
  if (!cachedTransport || cachedConfigKey !== key) {
    cachedTransport = new SmtpEmailTransport(config);
    cachedConfigKey = key;
  }
  return cachedTransport;
}

const DIRECT_EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_TRACKED_DIRECT_EMAIL_TIMESTAMPS = 5_000;

declare global {
  var __gatewardDirectEmailTimestamps: number[] | undefined;
}

function getDirectEmailTimestamps(): number[] {
  if (!globalThis.__gatewardDirectEmailTimestamps) {
    globalThis.__gatewardDirectEmailTimestamps = [];
  }
  return globalThis.__gatewardDirectEmailTimestamps;
}

function pruneDirectEmailTimestamps(list: number[], nowMs: number): void {
  const cutoff = nowMs - DIRECT_EMAIL_WINDOW_MS;
  while (list.length > 0 && list[0]! < cutoff) {
    list.shift();
  }
  while (list.length > MAX_TRACKED_DIRECT_EMAIL_TIMESTAMPS) {
    list.shift();
  }
}

export function recordDirectEmailSent(nowMs: number = Date.now()): void {
  const list = getDirectEmailTimestamps();
  pruneDirectEmailTimestamps(list, nowMs);
  list.push(nowMs);
}

export function getDirectEmailSent24hCount(nowMs: number = Date.now()): number {
  const list = getDirectEmailTimestamps();
  pruneDirectEmailTimestamps(list, nowMs);
  return list.length;
}

export function resetDirectEmailSentTrackerForTests(): void {
  globalThis.__gatewardDirectEmailTimestamps = [];
}

function persistDirectEmailBucket(): void {
  if (
    !process.env.DATABASE_URL?.trim() ||
    process.env.NODE_ENV === "test"
  ) {
    return;
  }
  void import("@/lib/db")
    .then(({ query }) =>
      query(
        `INSERT INTO sentinel_telemetry_buckets (
           bucket_start,
           window_minutes,
           scope_type,
           scope_key,
           signal_type,
           event_count
         )
         VALUES (
           date_trunc('hour', NOW()),
           60,
           'global',
           'email_direct',
           'email.direct_sent',
           1
         )
         ON CONFLICT (bucket_start, window_minutes, scope_type, scope_key, signal_type)
         DO UPDATE SET
           event_count = sentinel_telemetry_buckets.event_count + 1,
           updated_at = NOW()`,
      ),
    )
    .catch(() => undefined);
}

/**
 * Sends a zero-knowledge Gateward email through the configured transport
 * without logging recipient addresses, keys, or bodies.
 */
export async function sendEmail(message: EmailMessage): Promise<void> {
  await getEmailTransport().send({
    ...message,
    subject: sanitizeEmailSubject(message.subject),
  });
  recordDirectEmailSent();
  persistDirectEmailBucket();
}
