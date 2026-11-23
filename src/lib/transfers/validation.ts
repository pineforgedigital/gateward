import { z } from "zod";
import { calculateChunkCount, decodeBase64Url } from "@/lib/crypto";

export const MIN_TTL_SECONDS = 3600; // 1 hour
export const DEFAULT_TTL_SECONDS = 86400; // 24 hours
export const MAX_TTL_SECONDS = 604800; // 7 days (hard ceiling)
export const MAX_CHUNK_COUNT = 2048; // 2048 * 5 MiB = 10 GiB
export const MAX_TOTAL_SIZE_BYTES = 10 * 1024 * 1024 * 1024;
export const MIN_ENCRYPTED_METADATA_BYTES = 28; // 12B IV + 16B GCM tag
export const MAX_ENCRYPTED_METADATA_BYTES = 16 * 1024;

export const UNIFORM_UNAVAILABLE_BODY = {
  error: "This transfer is no longer available.",
} as const;

export const transferIdSchema = z.string().uuid();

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
