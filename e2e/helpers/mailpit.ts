const MAILPIT_API_URL =
  process.env.MAILPIT_API_URL ?? "http://127.0.0.1:8025";

export interface MailpitMessageSummary {
  ID: string;
  Subject?: string;
  To?: Array<{ Address?: string }>;
}

export interface MailpitMessageDetail {
  ID: string;
  Subject?: string;
  Text?: string;
  HTML?: string;
}

export async function clearMailpit(): Promise<void> {
  const res = await fetch(`${MAILPIT_API_URL}/api/v1/messages`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(`Mailpit DELETE failed with status ${res.status}`);
  }
}

export async function listMailpitMessages(): Promise<MailpitMessageSummary[]> {
  const res = await fetch(`${MAILPIT_API_URL}/api/v1/messages`);
  if (!res.ok) {
    throw new Error(`Mailpit list failed with status ${res.status}`);
  }
  const data = (await res.json()) as { messages?: MailpitMessageSummary[] };
  return data.messages ?? [];
}

export async function waitForMailpitMessage(
  toEmail: string,
  subjectSubstring: string,
  timeoutMs = 15_000,
): Promise<MailpitMessageDetail> {
  const target = toEmail.trim().toLowerCase();
  const needle = subjectSubstring.trim().toLowerCase();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const messages = await listMailpitMessages();
    const match = messages.find((msg) => {
      const recipients = (msg.To ?? []).map((r) =>
        String(r.Address ?? "").toLowerCase(),
      );
      const subject = String(msg.Subject ?? "").toLowerCase();
      return recipients.includes(target) && subject.includes(needle);
    });
    if (match) {
      const detailRes = await fetch(
        `${MAILPIT_API_URL}/api/v1/message/${match.ID}`,
      );
      if (!detailRes.ok) {
        throw new Error(
          `Failed to fetch Mailpit message ${match.ID} (${detailRes.status})`,
        );
      }
      return (await detailRes.json()) as MailpitMessageDetail;
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  throw new Error(
    `Timed out waiting for Mailpit email to ${toEmail} containing "${subjectSubstring}"`,
  );
}

export function extractResetPasswordUrl(message: MailpitMessageDetail): string {
  const haystack = `${message.Text ?? ""}\n${message.HTML ?? ""}`;
  const match =
    /https?:\/\/[^\s"'<>]+\/reset-password#[A-Za-z0-9_-]+/.exec(haystack);
  if (!match?.[0]) {
    throw new Error(
      "Could not find /reset-password#<token> link in Mailpit email body.",
    );
  }
  return match[0];
}

export function extractSixDigitOtp(message: MailpitMessageDetail): string {
  const haystack = `${message.Subject ?? ""}\n${message.Text ?? ""}\n${message.HTML ?? ""}`;
  const match = /\b(\d{6})\b/.exec(haystack);
  if (!match?.[1]) {
    throw new Error(
      "Could not find a 6-digit verification code in Mailpit email.",
    );
  }
  return match[1];
}

export function extractOrgInviteUrl(message: MailpitMessageDetail): string {
  const haystack = `${message.Text ?? ""}\n${message.HTML ?? ""}`;
  const match =
    /https?:\/\/[^\s"'<>]+\/signup\?orgInvite=[A-Za-z0-9_-]+(?:&(?:amp;)?email=[^\s"'<>]+)?/.exec(
      haystack,
    );
  if (!match?.[0]) {
    throw new Error(
      "Could not find /signup?orgInvite=<token> link in Mailpit email body.",
    );
  }
  return match[0].replace(/&amp;/g, "&");
}
