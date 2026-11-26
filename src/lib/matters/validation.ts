import { z } from "zod";
import {
  AES_GCM_OVERHEAD_BYTES,
  decodeBase64Url,
  MATTER_WRAPPED_KEY_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";

export const MAX_ENCRYPTED_MATTER_META_BYTES = 8 * 1024;
export const matterIdSchema = z.string().uuid("Invalid matter identifier.");

function base64UrlByteLengthSchema(
  label: string,
  minBytes: number,
  maxBytes: number,
) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .regex(/^[A-Za-z0-9_-]+$/, `${label} must be unpadded Base64URL.`)
    .refine((value) => {
      try {
        const len = decodeBase64Url(value).byteLength;
        return len >= minBytes && len <= maxBytes;
      } catch {
        return false;
      }
    }, `${label} has invalid byte length (${minBytes}..${maxBytes} bytes).`);
}

export const matterEnvelopeSchema = z.object({
  user_id: z.string().uuid(),
  recipient_key_version: z.number().int().min(1).max(1000).optional(),
  ephemeral_public_key: base64UrlByteLengthSchema(
    "ephemeral_public_key",
    X25519_PUBLIC_KEY_BYTES,
    X25519_PUBLIC_KEY_BYTES,
  ),
  wrapped_matter_key: base64UrlByteLengthSchema(
    "wrapped_matter_key",
    MATTER_WRAPPED_KEY_BYTES,
    MATTER_WRAPPED_KEY_BYTES,
  ),
});

export const createMatterSchema = z
  .object({
    matter_id: matterIdSchema,
    organization_id: z.string().uuid().nullable().optional(),
    encrypted_matter_meta: base64UrlByteLengthSchema(
      "encrypted_matter_meta",
      AES_GCM_OVERHEAD_BYTES + 2,
      MAX_ENCRYPTED_MATTER_META_BYTES,
    ),
    recipient_envelopes: z
      .array(matterEnvelopeSchema)
      .min(1)
      .max(50)
      .optional(),
  })
  .superRefine((data, ctx) => {
    const isOrg = Boolean(data.organization_id);
    const hasEnvelopes = Boolean(data.recipient_envelopes);

    if (isOrg && !hasEnvelopes) {
      ctx.addIssue({
        code: "custom",
        path: ["recipient_envelopes"],
        message:
          "Organization matters require X25519 recipient_envelopes for active members.",
      });
      return;
    }

    if (!isOrg && hasEnvelopes) {
      ctx.addIssue({
        code: "custom",
        path: ["recipient_envelopes"],
        message: "Personal matters must use KEK encryption without recipient_envelopes.",
      });
      return;
    }

    if (data.recipient_envelopes) {
      const seen = new Set<string>();
      for (const env of data.recipient_envelopes) {
        if (seen.has(env.user_id)) {
          ctx.addIssue({
            code: "custom",
            path: ["recipient_envelopes"],
            message: `Duplicate recipient_envelopes entry for ${env.user_id}.`,
          });
          return;
        }
        seen.add(env.user_id);
      }
    }
  });

export const updateMatterSchema = z
  .object({
    encrypted_matter_meta: base64UrlByteLengthSchema(
      "encrypted_matter_meta",
      AES_GCM_OVERHEAD_BYTES + 2,
      MAX_ENCRYPTED_MATTER_META_BYTES,
    ).optional(),
    status: z.enum(["active", "closed"]).optional(),
  })
  .refine(
    (data) =>
      data.encrypted_matter_meta !== undefined || data.status !== undefined,
    "Provide encrypted_matter_meta or status to update.",
  );

export interface MatterListItem {
  readonly id: string;
  readonly creator_user_id: string;
  readonly organization_id: string | null;
  readonly organization_name: string | null;
  readonly status: "active" | "closed" | "burned";
  readonly encrypted_matter_meta: string | null;
  readonly burned_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly key_envelope: {
    readonly recipient_key_version: number;
    readonly ephemeral_public_key: string;
    readonly wrapped_matter_key: string;
  } | null;
  readonly counts: {
    readonly transfers: number;
    readonly dropboxes: number;
    readonly rooms: number;
  };
}
