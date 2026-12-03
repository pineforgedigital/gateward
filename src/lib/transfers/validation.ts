import { z } from "zod";
import {
  calculateChunkCount,
  decodeBase64Url,
  MTK_BYTES,
  PIN_AUTH_VERIFIER_BYTES,
  PIN_SALT_BYTES,
  RECIPIENT_ACK_MAX_WIRE_BYTES,
  RECIPIENT_ACK_MIN_WIRE_BYTES,
  SERVER_KEY_SHARE_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";

export const MIN_TTL_SECONDS = 3600; // 1 hour
export const DEFAULT_TTL_SECONDS = 86400; // 24 hours
export const MAX_TTL_SECONDS = 2_592_000; // 30 days (hard ceiling)
export const MAX_DOWNLOADS_CAP = 25;
export const MAX_CHUNK_COUNT = 2048; // 2048 * 5 MiB = 10 GiB
export const MAX_TOTAL_SIZE_BYTES = 10 * 1024 * 1024 * 1024;
export const MIN_ENCRYPTED_METADATA_BYTES = 28; // 12B IV + 16B GCM tag
export const MAX_ENCRYPTED_METADATA_BYTES = 16 * 1024;
export const MIN_ENCRYPTED_LABEL_BYTES = 28; // 12B IV + 16B GCM tag
export const MAX_ENCRYPTED_LABEL_BYTES = 8 * 1024;
export const MAX_PIN_ATTEMPTS = 5;
export const MAX_OTP_ATTEMPTS = 5;

export const UNIFORM_UNAVAILABLE_BODY = {
  error: "This transfer is no longer available.",
} as const;

export const transferIdSchema = z.string().uuid();

function exactBase64UrlBytes(expectedBytes: number, label: string) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, `${label} must be an unpadded Base64URL string.`)
    .refine((value) => {
      try {
        return decodeBase64Url(value).byteLength === expectedBytes;
      } catch {
        return false;
      }
    }, `${label} must decode to exactly ${expectedBytes} bytes.`);
}

export const pinSaltSchema = exactBase64UrlBytes(PIN_SALT_BYTES, "pin_salt");
export const pinAuthVerifierSchema = exactBase64UrlBytes(
  PIN_AUTH_VERIFIER_BYTES,
  "pin_auth_verifier",
);
export const deliveryModeSchema = z.enum(["magic_link", "split_key_email"]);
export const serverKeyShareSchema = exactBase64UrlBytes(
  SERVER_KEY_SHARE_BYTES,
  "server_key_share",
);
export const keyASchema = exactBase64UrlBytes(MTK_BYTES, "key_a");
export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Verification code must be a 6-digit number.");
export const recipientEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid recipient email address.")
  .max(320, "Email must be 320 characters or fewer.");

export const initTransferSchema = z
  .object({
    chunk_count: z.number().int().min(1).max(MAX_CHUNK_COUNT),
    total_size_bytes: z.number().int().min(0).max(MAX_TOTAL_SIZE_BYTES),
    ttl_seconds: z
      .number()
      .int()
      .min(MIN_TTL_SECONDS)
      .max(MAX_TTL_SECONDS)
      .default(DEFAULT_TTL_SECONDS),
    burn_after_view: z.boolean().default(false),
    max_downloads: z
      .number()
      .int()
      .min(1)
      .max(MAX_DOWNLOADS_CAP)
      .nullable()
      .optional(),
    available_at: z
      .string()
      .datetime({ offset: true })
      .nullable()
      .optional(),
    pin_salt: pinSaltSchema.optional(),
    pin_auth_verifier: pinAuthVerifierSchema.optional(),
    delivery_mode: deliveryModeSchema.default("magic_link"),
    server_key_share: serverKeyShareSchema.optional(),
    recipient_email: recipientEmailSchema.optional(),
    organization_id: z.string().uuid().nullable().optional(),
    matter_id: z.string().uuid().nullable().optional(),
    batch_id: z.string().uuid().nullable().optional(),
    require_attestation: z.boolean().default(false),
    required_attestation_count: z.number().int().min(1).max(5).default(1),
    watermark_preview: z.boolean().default(false),
    require_fence_view: z.boolean().default(false),
    reminder_email: z.string().trim().max(320).nullable().optional(),
    reminder_offset_hours: z.number().int().nullable().optional(),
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

    if (
      data.burn_after_view === true &&
      data.max_downloads !== undefined &&
      data.max_downloads !== null &&
      data.max_downloads > 1
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["max_downloads"],
        message:
          "burn_after_view transfers cannot have max_downloads greater than 1.",
      });
    }

    if (data.require_attestation && data.required_attestation_count > 1) {
      if (data.burn_after_view === true || data.max_downloads === 1) {
        ctx.addIssue({
          code: "custom",
          path: ["burn_after_view"],
          message:
            "Multi-party attestation transfers cannot enable burn_after_view because remaining signers must still reveal and attest.",
        });
      }
      if (
        data.max_downloads !== undefined &&
        data.max_downloads !== null &&
        data.max_downloads < data.required_attestation_count
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["max_downloads"],
          message: `max_downloads must be at least ${data.required_attestation_count} to allow all required signers to reveal.`,
        });
      }
    }

    const hasSalt = data.pin_salt !== undefined;
    const hasVerifier = data.pin_auth_verifier !== undefined;
    if (hasSalt !== hasVerifier) {
      ctx.addIssue({
        code: "custom",
        path: [hasSalt ? "pin_auth_verifier" : "pin_salt"],
        message:
          "pin_salt and pin_auth_verifier must both be provided or both omitted.",
      });
    }

    if (data.delivery_mode === "split_key_email") {
      if (!data.server_key_share) {
        ctx.addIssue({
          code: "custom",
          path: ["server_key_share"],
          message:
            "server_key_share is required when delivery_mode is split_key_email.",
        });
      }
      if (!data.recipient_email) {
        ctx.addIssue({
          code: "custom",
          path: ["recipient_email"],
          message:
            "recipient_email is required when delivery_mode is split_key_email.",
        });
      }
    } else if (
      data.server_key_share !== undefined ||
      data.recipient_email !== undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["delivery_mode"],
        message:
          "server_key_share and recipient_email are only valid for split_key_email delivery.",
      });
    }
  });

export const sendTransferEmailSchema = z.object({
  recipient_email: recipientEmailSchema,
  key_a: keyASchema,
});

export const requestOtpSchema = z.object({
  email: recipientEmailSchema,
});

export const revealTransferSchema = z
  .object({
    pin_auth_verifier: pinAuthVerifierSchema.optional(),
    otp_code: otpCodeSchema.optional(),
  })
  .default({});

export const encryptedSenderLabelSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9_-]+$/,
    "encrypted_sender_label must be an unpadded Base64URL string.",
  )
  .refine((value) => {
    try {
      const bytes = decodeBase64Url(value);
      return (
        bytes.byteLength >= MIN_ENCRYPTED_LABEL_BYTES &&
        bytes.byteLength <= MAX_ENCRYPTED_LABEL_BYTES
      );
    } catch {
      return false;
    }
  }, `encrypted_sender_label must decode to between ${MIN_ENCRYPTED_LABEL_BYTES} and ${MAX_ENCRYPTED_LABEL_BYTES} bytes.`);

export const completeTransferSchema = z.object({
  encrypted_metadata: z
    .string()
    .regex(
      /^[A-Za-z0-9_-]+$/,
      "encrypted_metadata must be an unpadded Base64URL string.",
    )
    .refine((value) => {
      try {
        const bytes = decodeBase64Url(value);
        return (
          bytes.byteLength >= MIN_ENCRYPTED_METADATA_BYTES &&
          bytes.byteLength <= MAX_ENCRYPTED_METADATA_BYTES
        );
      } catch {
        return false;
      }
    }, `encrypted_metadata must decode to between ${MIN_ENCRYPTED_METADATA_BYTES} and ${MAX_ENCRYPTED_METADATA_BYTES} bytes.`),
  encrypted_sender_label: encryptedSenderLabelSchema.optional(),
});

export const updateTransferLabelSchema = z.object({
  encrypted_sender_label: encryptedSenderLabelSchema.nullable(),
});

export const submitAckSchema = z.object({
  ack_token: z.string().trim().min(16).max(256),
  ephemeral_public_key: exactBase64UrlBytes(
    X25519_PUBLIC_KEY_BYTES,
    "ephemeral_public_key",
  ),
  encrypted_ack: z
    .string()
    .regex(
      /^[A-Za-z0-9_-]+$/,
      "encrypted_ack must be an unpadded Base64URL string.",
    )
    .refine((value) => {
      try {
        const bytes = decodeBase64Url(value);
        return (
          bytes.byteLength >= RECIPIENT_ACK_MIN_WIRE_BYTES &&
          bytes.byteLength <= RECIPIENT_ACK_MAX_WIRE_BYTES
        );
      } catch {
        return false;
      }
    }, `encrypted_ack must decode to between ${RECIPIENT_ACK_MIN_WIRE_BYTES} and ${RECIPIENT_ACK_MAX_WIRE_BYTES} bytes.`),
});

/**
 * Aligns `burn_after_view` and `max_downloads` (1..25 or null) consistently.
 */
export function normalizeDownloadBudget(
  burnAfterView: boolean,
  maxDownloads?: number | null,
): { burnAfterView: boolean; maxDownloads: number | null } {
  if (maxDownloads === 1) {
    return { burnAfterView: true, maxDownloads: 1 };
  }
  if (maxDownloads !== undefined && maxDownloads !== null) {
    return { burnAfterView: false, maxDownloads };
  }
  if (burnAfterView) {
    return { burnAfterView: true, maxDownloads: 1 };
  }
  return { burnAfterView: false, maxDownloads: null };
}

/**
 * Validates that an optional embargoed `available_at` timestamp is in the future
 * and strictly before `nowMs + ttlSeconds * 1000`.
 */
export function validateAvailableAtWindow(
  availableAtIso: string | null | undefined,
  ttlSeconds: number,
  nowMs: number = Date.now(),
): { ok: true; availableAt: Date | null } | { ok: false; error: string } {
  if (!availableAtIso) {
    return { ok: true, availableAt: null };
  }
  const availableMs = Date.parse(availableAtIso);
  if (!Number.isFinite(availableMs)) {
    return { ok: false, error: "available_at must be a valid ISO-8601 timestamp." };
  }
  if (availableMs <= nowMs) {
    return { ok: false, error: "available_at must be a future timestamp." };
  }
  const expiresMs = nowMs + ttlSeconds * 1000;
  if (availableMs >= expiresMs) {
    return {
      ok: false,
      error: "available_at must be strictly earlier than expires_at.",
    };
  }
  return { ok: true, availableAt: new Date(availableMs) };
}

/**
 * Decodes validated unpadded Base64URL encrypted metadata into a Node Buffer for BYTEA storage.
 */
export function decodeEncryptedMetadataBase64Url(encoded: string): Buffer {
  return Buffer.from(decodeBase64Url(encoded));
}

/**
 * Decodes validated unpadded Base64URL encrypted private label into a Node Buffer for BYTEA storage.
 */
export function decodeEncryptedLabelBase64Url(encoded: string): Buffer {
  return Buffer.from(decodeBase64Url(encoded));
}
