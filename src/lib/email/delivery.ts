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

/**
 * Attempts immediate SMTP delivery for non-OTP emails and transparently enqueues
 * a bounded `email.send` background retry job on transient SMTP errors.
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
