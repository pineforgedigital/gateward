import { z } from "zod";
import {
  calculateChunkCount,
  decodeBase64Url,
  PIN_AUTH_VERIFIER_BYTES,
  PIN_SALT_BYTES,
} from "@/lib/crypto";

export const MIN_TTL_SECONDS = 3600; // 1 hour
export const DEFAULT_TTL_SECONDS = 86400; // 24 hours
export const MAX_TTL_SECONDS = 604800; // 7 days (hard ceiling)
export const MAX_CHUNK_COUNT = 2048; // 2048 * 5 MiB = 10 GiB
export const MAX_TOTAL_SIZE_BYTES = 10 * 1024 * 1024 * 1024;
export const MIN_ENCRYPTED_METADATA_BYTES = 28; // 12B IV + 16B GCM tag
export const MAX_ENCRYPTED_METADATA_BYTES = 16 * 1024;
export const MAX_PIN_ATTEMPTS = 5;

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
    pin_salt: pinSaltSchema.optional(),
    pin_auth_verifier: pinAuthVerifierSchema.optional(),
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
  });

export const revealTransferSchema = z
  .object({
    pin_auth_verifier: pinAuthVerifierSchema.optional(),
  })
  .default({});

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
});

/**
 * Decodes validated unpadded Base64URL encrypted metadata into a Node Buffer for BYTEA storage.
 */
export function decodeEncryptedMetadataBase64Url(encoded: string): Buffer {
  return Buffer.from(decodeBase64Url(encoded));
}
