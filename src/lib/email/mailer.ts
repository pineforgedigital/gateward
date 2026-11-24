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

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string | null;
  pass: string | null;
  from: string;
}

function resolveSmtpConfig(): SmtpConfig {
  const host = process.env.SMTP_HOST?.trim() || "127.0.0.1";
  const rawPort = process.env.SMTP_PORT?.trim();
  const port = rawPort ? Number.parseInt(rawPort, 10) : 1025;
  const secure = process.env.SMTP_SECURE?.trim().toLowerCase() === "true";
  const user = process.env.SMTP_USER?.trim() || null;
  const pass = process.env.SMTP_PASS?.trim() || null;
  const from = process.env.SMTP_FROM?.trim() || "Gateward <noreply@gateward.dev>";

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 1025,
    secure,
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
