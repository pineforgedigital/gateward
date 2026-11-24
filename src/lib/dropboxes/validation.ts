import { z } from "zod";
import {
  calculateChunkCount,
  decodeBase64Url,
  WRAPPED_MTK_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import type { OrgRole } from "@/lib/orgs/validation";
import {
  completeTransferSchema,
  DEFAULT_TTL_SECONDS,
  MAX_CHUNK_COUNT,
  MAX_TTL_SECONDS,
  MIN_TTL_SECONDS,
} from "@/lib/transfers/validation";

export const DEFAULT_DROPBOX_MAX_SIZE_BYTES = 536_870_912; // 512 MiB
export const MAX_DROPBOX_SIZE_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB (Team tier ceiling)
export const DEFAULT_DROPBOX_MAX_SUBMISSIONS = 10;
export const MAX_DROPBOX_SUBMISSIONS = 100;

export const UNIFORM_DROPBOX_UNAVAILABLE_BODY = {
  error: "This dropbox is no longer accepting submissions.",
} as const;

export type LiveDropboxStatus = "active" | "closed" | "expired";

export interface DropboxSummaryItem {
  id: string;
  title: string;
  organizationId: string | null;
  organizationName: string | null;
  memberRole: OrgRole | null;
  activeRecipientCount: number | null;
  maxSizeBytes: number;
  maxSubmissions: number;
  submissionCount: number;
  status: string;
  liveStatus: LiveDropboxStatus;
  expiresAt: string;
  createdAt: string;
}

export interface InboundTransferSummaryItem {
  id: string;
  dropboxId: string | null;
  dropboxTitle: string | null;
  organizationId: string | null;
  organizationName: string | null;
  hasKeyEnvelope: boolean;
  canBurn: boolean;
  chunkCount: number;
  totalSizeBytes: number;
  downloadCount: number;
  status: string;
  liveStatus: "active" | "viewed" | "expired" | "burned" | "pending";
  expiresAt: string;
  storagePurgedAt: string | null;
  createdAt: string;
}

export function computeLiveDropboxStatus(
  input: { status: string; expiresAt: Date },
  now: Date = new Date(),
): LiveDropboxStatus {
  if (input.status === "closed") {
    return "closed";
  }
  if (
    input.status === "expired" ||
    input.expiresAt.getTime() <= now.getTime()
  ) {
    return "expired";
  }
  return "active";
}

function exactBase64UrlBytesSchema(expectedBytes: number, label: string) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, `${label} must be unpadded Base64URL.`)
    .refine((value) => {
      try {
        return decodeBase64Url(value).byteLength === expectedBytes;
      } catch {
        return false;
      }
    }, `${label} must decode to exactly ${expectedBytes} bytes.`);
}

export const createDropboxSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required.")
    .max(120, "Title must be 120 characters or fewer."),
  organization_id: z.string().uuid().nullable().optional(),
  max_size_bytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_DROPBOX_SIZE_BYTES)
    .default(DEFAULT_DROPBOX_MAX_SIZE_BYTES),
  max_submissions: z
    .number()
    .int()
    .min(1)
    .max(MAX_DROPBOX_SUBMISSIONS)
    .default(DEFAULT_DROPBOX_MAX_SUBMISSIONS),
  ttl_seconds: z
    .number()
    .int()
    .min(MIN_TTL_SECONDS)
    .max(MAX_TTL_SECONDS)
    .default(MAX_TTL_SECONDS),
});

export const dropboxInitSchema = z
  .object({
    chunk_count: z.number().int().min(1).max(MAX_CHUNK_COUNT),
    total_size_bytes: z.number().int().min(0).max(MAX_DROPBOX_SIZE_BYTES),
    ttl_seconds: z
      .number()
      .int()
      .min(MIN_TTL_SECONDS)
      .max(MAX_TTL_SECONDS)
      .default(DEFAULT_TTL_SECONDS),
  })
  .superRefine((data, ctx) => {
    const expectedChunks = calculateChunkCount(data.total_size_bytes);
    if (data.chunk_count !== expectedChunks) {
      ctx.addIssue({
        code: "custom",
        path: ["chunk_count"],
        message: `chunk_count must equal ${expectedChunks} for ${data.total_size_bytes} bytes.`,
      });
    }
  });

export const recipientEnvelopeSchema = z.object({
  user_id: z.string().uuid(),
  ephemeral_public_key: exactBase64UrlBytesSchema(
    X25519_PUBLIC_KEY_BYTES,
    "ephemeral_public_key",
  ),
  wrapped_mtk: exactBase64UrlBytesSchema(WRAPPED_MTK_BYTES, "wrapped_mtk"),
});

export const dropboxCompleteSchema = z
  .object({
    transfer_uuid: z.string().uuid(),
    ephemeral_public_key: exactBase64UrlBytesSchema(
      X25519_PUBLIC_KEY_BYTES,
      "ephemeral_public_key",
    ).optional(),
    wrapped_mtk: exactBase64UrlBytesSchema(
      WRAPPED_MTK_BYTES,
      "wrapped_mtk",
    ).optional(),
    recipient_envelopes: z
      .array(recipientEnvelopeSchema)
      .min(1, "At least one recipient key envelope is required.")
      .max(50, "Too many recipient key envelopes.")
      .optional(),
    encrypted_metadata: completeTransferSchema.shape.encrypted_metadata,
  })
  .superRefine((data, ctx) => {
    const hasPersonal =
      data.ephemeral_public_key !== undefined || data.wrapped_mtk !== undefined;
    const hasFullPersonal =
      data.ephemeral_public_key !== undefined && data.wrapped_mtk !== undefined;
    const hasTeam = data.recipient_envelopes !== undefined;

    if (hasTeam && hasPersonal) {
      ctx.addIssue({
        code: "custom",
        path: ["recipient_envelopes"],
        message:
          "Cannot supply both personal wrapped_mtk and recipient_envelopes.",
      });
      return;
    }

    if (!hasTeam && !hasFullPersonal) {
      ctx.addIssue({
        code: "custom",
        path: ["ephemeral_public_key"],
        message:
          "Either personal (ephemeral_public_key + wrapped_mtk) or team recipient_envelopes is required.",
      });
      return;
    }

    if (data.recipient_envelopes) {
      const seen = new Set<string>();
      for (let i = 0; i < data.recipient_envelopes.length; i++) {
        const uid = data.recipient_envelopes[i]!.user_id;
        if (seen.has(uid)) {
          ctx.addIssue({
            code: "custom",
            path: ["recipient_envelopes", i, "user_id"],
            message: `Duplicate recipient user_id in envelopes: ${uid}`,
          });
          return;
        }
        seen.add(uid);
      }
    }
  });
