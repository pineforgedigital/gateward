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

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly requireTLS: boolean;
  readonly user: string | null;
  readonly pass: string | null;
  readonly from: string;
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
  const from = env.SMTP_FROM?.trim() || "Gateward <noreply@gateward.dev>";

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

class SmtpEmailTransport implements EmailTransport {
  private readonly transporter: Transporter;
  private readonly fromAddress: string;

  constructor(config: SmtpConfig) {
    this.fromAddress = config.from;
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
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
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  }
}

let cachedTransport: EmailTransport | null = null;
let cachedConfigKey: string | null = null;

/**
 * Returns the configured provider-agnostic email transport (defaults to local SMTP/Mailpit).
 */
export function getEmailTransport(): EmailTransport {
  const config = resolveSmtpConfig();
  const key = `${config.host}:${config.port}:${config.secure}:${config.user ?? ""}:${config.from}`;
  if (!cachedTransport || cachedConfigKey !== key) {
    cachedTransport = new SmtpEmailTransport(config);
    cachedConfigKey = key;
  }
  return cachedTransport;
}

/**
 * Sends a zero-knowledge Gateward email through the configured transport
 * without logging recipient addresses, keys, or bodies.
 */
export async function sendEmail(message: EmailMessage): Promise<void> {
  await getEmailTransport().send(message);
}
