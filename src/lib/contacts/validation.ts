import { z } from "zod";
import {
  calculateChunkCount,
  decodeBase64Url,
  WRAPPED_MTK_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import type { LiveTransferStatus } from "@/lib/transfers/status";
import {
  completeTransferSchema,
  DEFAULT_TTL_SECONDS,
  encryptedSenderLabelSchema,
  MAX_CHUNK_COUNT,
  MAX_TTL_SECONDS,
  MIN_TTL_SECONDS,
} from "@/lib/transfers/validation";

export const MAX_CONTACT_DROP_SIZE_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB (Team tier ceiling)

export const contactIdSchema = z.string().uuid();

export const contactRequestSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid email address.")
    .max(320, "Email must be 320 characters or fewer."),
});

export const verifyContactSchema = z
  .object({
    verified: z.boolean().default(true),
  })
  .default({ verified: true });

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

export const contactDropInitSchema = z
  .object({
    recipient_id: z.string().uuid(),
    chunk_count: z.number().int().min(1).max(MAX_CHUNK_COUNT),
    total_size_bytes: z.number().int().min(0).max(MAX_CONTACT_DROP_SIZE_BYTES),
    ttl_seconds: z
      .number()
      .int()
      .min(MIN_TTL_SECONDS)
      .max(MAX_TTL_SECONDS)
      .default(DEFAULT_TTL_SECONDS),
    burn_after_view: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (
      !Number.isSafeInteger(data.total_size_bytes) ||
      data.total_size_bytes < 0
    ) {
      return;
    }
    const expectedChunks = calculateChunkCount(data.total_size_bytes);
    if (data.chunk_count !== expectedChunks) {
      ctx.addIssue({
        code: "custom",
        path: ["chunk_count"],
        message: `chunk_count must equal ${expectedChunks} for ${data.total_size_bytes} bytes.`,
      });
    }
  });

export const contactDropCompleteSchema = z.object({
  ephemeral_public_key: exactBase64UrlBytesSchema(
    X25519_PUBLIC_KEY_BYTES,
    "ephemeral_public_key",
  ),
  wrapped_mtk: exactBase64UrlBytesSchema(WRAPPED_MTK_BYTES, "wrapped_mtk"),
  recipient_key_version: z.number().int().min(1).optional(),
  encrypted_metadata: completeTransferSchema.shape.encrypted_metadata,
  encrypted_sender_label: encryptedSenderLabelSchema.optional(),
  notify_recipient_email: z.boolean().default(false),
});

/**
 * Formats a 64-character SHA-256 hex digest into 16 uppercase 4-character blocks.
 */
export function formatKeyFingerprint(hexDigest: string): string {
  const normalized = hexDigest.trim().toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(normalized)) {
    throw new Error("Key fingerprint must be a 64-character hex SHA-256 digest.");
  }

  const blocks: string[] = [];
  for (let i = 0; i < normalized.length; i += 4) {
    blocks.push(normalized.slice(i, i + 4));
  }
  return blocks.join(" ");
}

export interface AcceptedContactItem {
  id: string;
  contactUserId: string;
  email: string;
  publicKey: string;
  keyVersion: number;
  fingerprint: string;
  fingerprintVerified: boolean;
  createdAt: string;
}

export interface PendingContactRequestItem {
  id: string;
  direction: "incoming" | "outgoing";
  peerUserId: string;
  email: string;
  publicKey: string;
  fingerprint: string;
  createdAt: string;
}

export interface IncomingContactDropItem {
  id: string;
  senderId: string | null;
  senderEmail: string | null;
  chunkCount: number;
  totalSizeBytes: number;
  burnAfterView: boolean;
  downloadCount: number;
  status: string;
  liveStatus: LiveTransferStatus;
  expiresAt: string;
  storagePurgedAt: string | null;
  createdAt: string;
}

export interface ContactsWorkspaceData {
  myEmail: string;
  myPublicKey: string;
  myFingerprint: string;
  acceptedContacts: AcceptedContactItem[];
  incomingRequests: PendingContactRequestItem[];
  outgoingRequests: PendingContactRequestItem[];
  incomingDrops: IncomingContactDropItem[];
  accountKeys: {
    kdfSalt: string | null;
    encryptedPrivateKey: string;
  } | null;
  nowMs: number;
}
