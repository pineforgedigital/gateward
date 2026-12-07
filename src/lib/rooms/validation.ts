import { z } from "zod";
import {
  AES_GCM_OVERHEAD_BYTES,
  calculateChunkCount,
  decodeBase64Url,
  PIN_AUTH_VERIFIER_BYTES,
  PIN_SALT_BYTES,
  ROOM_ACCESS_VERIFIER_BYTES,
  ROOM_NOTE_MAX_CHARS,
  ROOM_WRAPPED_KEY_BYTES,
  ROOM_WRAPPED_KEY_PIN_BYTES,
  ROOM_WRAPPED_PIN_KEY_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import {
  DEFAULT_TTL_SECONDS,
  MAX_CHUNK_COUNT,
  MAX_TOTAL_SIZE_BYTES,
  MAX_TTL_SECONDS,
  MIN_TTL_SECONDS,
} from "@/lib/transfers/validation";

export const DEFAULT_ROOM_MAX_ITEMS = 50;
export const MAX_ROOM_ITEMS = 100;
export const MAX_ROOM_FAIL_ATTEMPTS = 5;
export const MAX_ENCRYPTED_ROOM_META_BYTES = 4096;
export const MAX_ENCRYPTED_ITEM_META_BYTES = 16_384;
export const MAX_ENCRYPTED_NOTE_BYTES = ROOM_NOTE_MAX_CHARS * 4 + AES_GCM_OVERHEAD_BYTES;

export const UNIFORM_ROOM_UNAVAILABLE_BODY = {
  error: "This exchange room is no longer available.",
} as const;

export const roomIdSchema = z.string().uuid("Invalid room identifier.");
export const roomItemIdSchema = z.string().uuid("Invalid room item identifier.");

function base64UrlByteLengthSchema(
  label: string,
  minBytes: number,
  maxBytes: number,
) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .refine((value) => {
      try {
        const len = decodeBase64Url(value).byteLength;
        return len >= minBytes && len <= maxBytes;
      } catch {
        return false;
      }
    }, `${label} has invalid encoding or byte length (${minBytes}..${maxBytes} bytes).`);
}

export const roomEnvelopeSchema = z.object({
  user_id: z.string().uuid(),
  recipient_key_version: z.number().int().min(1).max(1000).optional(),
  ephemeral_public_key: base64UrlByteLengthSchema(
    "ephemeral_public_key",
    X25519_PUBLIC_KEY_BYTES,
    X25519_PUBLIC_KEY_BYTES,
  ),
  wrapped_room_key: base64UrlByteLengthSchema(
    "wrapped_room_key",
    ROOM_WRAPPED_KEY_BYTES,
    ROOM_WRAPPED_KEY_PIN_BYTES,
  ),
});

export const createRoomSchema = z
  .object({
    room_id: roomIdSchema,
    organization_id: z.string().uuid().nullable().optional(),
    matter_id: z.string().uuid().nullable().optional(),
    encrypted_room_meta: base64UrlByteLengthSchema(
      "encrypted_room_meta",
      AES_GCM_OVERHEAD_BYTES + 2,
      MAX_ENCRYPTED_ROOM_META_BYTES,
    ),
    access_verifier: base64UrlByteLengthSchema(
      "access_verifier",
      ROOM_ACCESS_VERIFIER_BYTES,
      ROOM_ACCESS_VERIFIER_BYTES,
    ),
    ttl_seconds: z
      .number()
      .int()
      .min(MIN_TTL_SECONDS)
      .max(MAX_TTL_SECONDS)
      .default(DEFAULT_TTL_SECONDS),
    max_items: z
      .number()
      .int()
      .min(1)
      .max(MAX_ROOM_ITEMS)
      .optional(),
    max_total_bytes: z
      .number()
      .int()
      .min(1024)
      .max(MAX_TOTAL_SIZE_BYTES)
      .optional(),
    pin_salt: base64UrlByteLengthSchema(
      "pin_salt",
      PIN_SALT_BYTES,
      PIN_SALT_BYTES,
    ).optional(),
    pin_auth_verifier: base64UrlByteLengthSchema(
      "pin_auth_verifier",
      PIN_AUTH_VERIFIER_BYTES,
      PIN_AUTH_VERIFIER_BYTES,
    ).optional(),
    recipient_envelopes: z
      .array(roomEnvelopeSchema)
      .min(1, "At least one recipient envelope is required.")
      .max(25),
  })
  .superRefine((data, ctx) => {
    const hasPinSalt = Boolean(data.pin_salt);
    const hasPinVerifier = Boolean(data.pin_auth_verifier);
    if (hasPinSalt !== hasPinVerifier) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Both pin_salt and pin_auth_verifier are required for PIN protection.",
      });
    }
    const expectedWrapLen = hasPinSalt
      ? ROOM_WRAPPED_KEY_PIN_BYTES
      : ROOM_WRAPPED_KEY_BYTES;
    const seenUsers = new Set<string>();
    for (const env of data.recipient_envelopes) {
      if (seenUsers.has(env.user_id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate recipient_envelopes entry for ${env.user_id}.`,
        });
      }
      seenUsers.add(env.user_id);
      if (decodeBase64Url(env.wrapped_room_key).byteLength !== expectedWrapLen) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `wrapped_room_key must be exactly ${expectedWrapLen} bytes.`,
        });
      }
    }
  });

export const roomAccessSchema = z.object({
  access_verifier: base64UrlByteLengthSchema(
    "access_verifier",
    ROOM_ACCESS_VERIFIER_BYTES,
    ROOM_ACCESS_VERIFIER_BYTES,
  ).optional(),
  pin_auth_verifier: base64UrlByteLengthSchema(
    "pin_auth_verifier",
    PIN_AUTH_VERIFIER_BYTES,
    PIN_AUTH_VERIFIER_BYTES,
  ).optional(),
});

export const createRoomNoteSchema = z.object({
  item_id: roomItemIdSchema,
  encrypted_metadata: base64UrlByteLengthSchema(
    "encrypted_metadata",
    AES_GCM_OVERHEAD_BYTES + 2,
    MAX_ENCRYPTED_ITEM_META_BYTES,
  ),
  encrypted_note: base64UrlByteLengthSchema(
    "encrypted_note",
    AES_GCM_OVERHEAD_BYTES + 1,
    MAX_ENCRYPTED_NOTE_BYTES,
  ),
});

export const initRoomFileItemSchema = z
  .object({
    item_id: roomItemIdSchema,
    chunk_count: z
      .number()
      .int()
      .min(1)
      .max(MAX_CHUNK_COUNT),
    total_size_bytes: z
      .number()
      .int()
      .min(0)
      .max(MAX_TOTAL_SIZE_BYTES),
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
        code: z.ZodIssueCode.custom,
        path: ["chunk_count"],
        message: `chunk_count must equal ${expectedChunks} for ${data.total_size_bytes} bytes.`,
      });
    }
  });

export const completeRoomFileItemSchema = z.object({
  encrypted_metadata: base64UrlByteLengthSchema(
    "encrypted_metadata",
    AES_GCM_OVERHEAD_BYTES + 2,
    MAX_ENCRYPTED_ITEM_META_BYTES,
  ),
});

export const rotateRoomPinPayloadSchema = z
  .object({
    pin_salt: base64UrlByteLengthSchema("pin_salt", PIN_SALT_BYTES, PIN_SALT_BYTES),
    pin_auth_verifier: base64UrlByteLengthSchema(
      "pin_auth_verifier",
      PIN_AUTH_VERIFIER_BYTES,
      PIN_AUTH_VERIFIER_BYTES,
    ),
    access_verifier: base64UrlByteLengthSchema(
      "access_verifier",
      ROOM_ACCESS_VERIFIER_BYTES,
      ROOM_ACCESS_VERIFIER_BYTES,
    ),
    pin_key_mode: z.enum(["wrapped_ikm", "gate_only"]),
    wrapped_content_pin_key: base64UrlByteLengthSchema(
      "wrapped_content_pin_key",
      ROOM_WRAPPED_PIN_KEY_BYTES,
      ROOM_WRAPPED_PIN_KEY_BYTES,
    )
      .nullable()
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.pin_key_mode === "wrapped_ikm" && !data.wrapped_content_pin_key) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["wrapped_content_pin_key"],
        message: "wrapped_content_pin_key is required when pin_key_mode is wrapped_ikm.",
      });
    }
    if (data.pin_key_mode === "gate_only" && data.wrapped_content_pin_key) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["wrapped_content_pin_key"],
        message: "wrapped_content_pin_key must be null when pin_key_mode is gate_only.",
      });
    }
  });

export const updateRoomControlsSchema = z
  .object({
    guest_uploads_paused: z.boolean().optional(),
    rotate_pin: rotateRoomPinPayloadSchema.optional(),
  })
  .refine(
    (data) =>
      data.guest_uploads_paused !== undefined || data.rotate_pin !== undefined,
    { message: "Specify guest_uploads_paused or rotate_pin." },
  );
