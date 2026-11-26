import { z } from "zod";

export const WEBHOOK_EVENTS = [
  "transfer.created",
  "transfer.revealed",
  "transfer.burned",
  "transfer.pin_locked",
  "dropbox.submission_received",
  "dropbox.slot_reviewed",
  "org.member_revoked",
  "room.created",
  "room.item_added",
  "room.burned",
  "matter.created",
  "matter.burned",
  "portal.updated",
  "transfer.attested",
  "reminder.sent",
  "batch.created",
  "batch.revoked",
  "compliance.pack_exported",
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

export const MAX_ACTIVE_WEBHOOKS_PER_USER = 10;

export const webhookIdSchema = z.string().uuid();

export const createWebhookSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "Webhook URL is required.")
    .max(512, "Webhook URL must be 512 characters or fewer."),
  events: z
    .array(z.enum(WEBHOOK_EVENTS))
    .min(1, "Select at least one webhook event.")
    .max(WEBHOOK_EVENTS.length)
    .transform((items) => Array.from(new Set(items))),
  organization_id: z.string().uuid().nullable().optional(),
});
