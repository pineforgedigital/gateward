import { sendEmail, type EmailMessage } from "@/lib/email/mailer";
import { enqueueJob } from "@/lib/jobs/worker";

export interface EmailDeliveryResult {
  readonly delivered: boolean;
  readonly queuedForRetry: boolean;
}

export interface EmailDeliveryOptions {
  readonly maxAttempts?: number;
  readonly sendFn?: (message: EmailMessage) => Promise<void>;
  readonly enqueueFn?: (
    jobType: string,
    payload: Record<string, unknown>,
    options?: { maxAttempts?: number; runAt?: Date },
  ) => Promise<{ id: string }>;
}

const TRANSFER_FRAGMENT_LINK_PATTERN = /\/(?:d|u|r)\/[0-9a-f-]{36}#/i;

/**
 * Attempts immediate delivery for non-OTP emails and transparently enqueues
 * a bounded `email.send` background retry job on transient failures.
 * Transfer decryption links (`/d/<uuid>#...`) are strictly refused from being
 * persisted into `background_jobs`.
 */
export async function sendEmailWithRetryFallback(
  message: EmailMessage,
  options?: EmailDeliveryOptions,
): Promise<EmailDeliveryResult> {
  const sendFn = options?.sendFn ?? sendEmail;
  const enqueueFn = options?.enqueueFn ?? enqueueJob;
  const maxAttempts = options?.maxAttempts ?? 5;

  try {
    await sendFn(message);
    return { delivered: true, queuedForRetry: false };
  } catch {
    if (
      TRANSFER_FRAGMENT_LINK_PATTERN.test(message.text) ||
      TRANSFER_FRAGMENT_LINK_PATTERN.test(message.html)
    ) {
      throw new Error(
        "Refusing to enqueue email retry containing a transfer decryption link fragment.",
      );
    }
    await enqueueFn(
      "email.send",
      {
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      },
      { maxAttempts },
    );
    return { delivered: false, queuedForRetry: true };
  }
}
