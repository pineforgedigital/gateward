import { z } from "zod";
import { MAX_BULK_RECIPIENTS_HARD_CAP } from "@/lib/batches/csv";
import { decodeBase64Url } from "@/lib/crypto";
import type { LiveDropboxStatus } from "@/lib/dropboxes/validation";
import type { LiveTransferStatus } from "@/lib/transfers/status";

export const BATCH_MODES = ["transfer", "dropbox_invite"] as const;
export type BatchMode = (typeof BATCH_MODES)[number];

export const BATCH_STATUSES = ["active", "revoked"] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const MAX_BATCH_RECIPIENTS_CAP = MAX_BULK_RECIPIENTS_HARD_CAP;

export const batchIdSchema = z.string().uuid("Invalid batch identifier.");

const encryptedBatchLabelSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/, "encrypted_batch_label must be unpadded Base64URL.")
  .refine((value) => {
    try {
      const len = decodeBase64Url(value).byteLength;
      return len >= 28 && len <= 8 * 1024;
    } catch {
      return false;
    }
  }, "encrypted_batch_label must be 28 to 8192 bytes.");

export const createBatchSchema = z
  .object({
    id: z.string().uuid().optional(),
    mode: z.enum(BATCH_MODES),
    recipient_count: z
      .number()
      .int()
      .min(1, "At least 1 recipient is required.")
      .max(
        MAX_BATCH_RECIPIENTS_CAP,
        `A batch cannot exceed ${MAX_BATCH_RECIPIENTS_CAP} recipients.`,
      ),
    organization_id: z.string().uuid().nullable().optional(),
    matter_id: z.string().uuid().nullable().optional(),
    target_dropbox_id: z.string().uuid().nullable().optional(),
    encrypted_batch_label: encryptedBatchLabelSchema.nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.mode === "transfer" && data.target_dropbox_id) {
      ctx.addIssue({
        code: "custom",
        path: ["target_dropbox_id"],
        message: "target_dropbox_id applies only to dropbox_invite batches.",
      });
    }
  });

export const sendBatchDropboxInviteSchema = z.object({
  recipient_email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Valid recipient email address is required.")
    .max(320, "Recipient email must be 320 characters or fewer.")
    .refine(
      (v) => !/[\r\n\u0000-\u001F\u007F]/.test(v),
      "Recipient email contains invalid characters.",
    ),
  dropbox_id: z.string().uuid().optional(),
  custom_note: z
    .string()
    .trim()
    .max(300, "Invite note must be 300 characters or fewer.")
    .refine(
      (v) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v),
      "Invite note contains invalid control characters.",
    )
    .optional(),
});

export interface BatchStatusCounts {
  readonly totalTransfers: number;
  readonly pending: number;
  readonly active: number;
  readonly viewed: number;
  readonly attested: number;
  readonly burned: number;
  readonly expired: number;
  readonly totalDropboxes: number;
  readonly dropboxSubmissions: number;
}

export interface BatchSummaryItem {
  readonly id: string;
  readonly creatorUserId: string;
  readonly organizationId: string | null;
  readonly organizationName: string | null;
  readonly matterId: string | null;
  readonly targetDropboxId: string | null;
  readonly mode: BatchMode;
  readonly encryptedBatchLabel: string | null;
  readonly recipientCount: number;
  readonly dispatchedCount: number;
  readonly status: BatchStatus;
  readonly createdAt: string;
  readonly revokedAt: string | null;
  readonly counts: BatchStatusCounts;
}

export interface BatchTransferItem {
  readonly id: string;
  readonly status: string;
  readonly liveStatus: LiveTransferStatus;
  readonly downloadCount: number;
  readonly requireAttestation: boolean;
  readonly attestedAt: string | null;
  readonly expiresAt: string;
  readonly createdAt: string;
  readonly encryptedSenderLabel: string | null;
}

export interface BatchDropboxItem {
  readonly id: string;
  readonly title: string;
  readonly submissionCount: number;
  readonly maxSubmissions: number;
  readonly liveStatus: LiveDropboxStatus;
  readonly expiresAt: string;
  readonly createdAt: string;
}

export interface BatchDetailResponse {
  readonly batch: BatchSummaryItem;
  readonly transfers: readonly BatchTransferItem[];
  readonly dropboxes: readonly BatchDropboxItem[];
}
