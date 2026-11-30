import { describe, expect, it } from "vitest";
import {
  AES_GCM_OVERHEAD_BYTES,
  encodeBase64Url,
  MATTER_WRAPPED_KEY_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import {
  createMatterSchema,
  updateMatterSchema,
} from "@/lib/matters/validation";

const MATTER_UUID = "550e8400-e29b-41d4-a716-446655440000";
const ORG_UUID = "660e8400-e29b-41d4-a716-446655440001";
const USER_1_UUID = "770e8400-e29b-41d4-a716-446655440002";
const USER_2_UUID = "880e8400-e29b-41d4-a716-446655440003";

function b64Bytes(len: number, fill = 0xab): string {
  return encodeBase64Url(new Uint8Array(len).fill(fill));
}

describe("Matters Validation Schemas", () => {
  const validMetaB64 = b64Bytes(AES_GCM_OVERHEAD_BYTES + 16);
  const validPubKeyB64 = b64Bytes(X25519_PUBLIC_KEY_BYTES, 0x11);
  const validWrappedKeyB64 = b64Bytes(MATTER_WRAPPED_KEY_BYTES, 0x22);

  it("accepts valid personal matters without recipient_envelopes", () => {
    const parsed = createMatterSchema.safeParse({
      matter_id: MATTER_UUID,
      organization_id: null,
      encrypted_matter_meta: validMetaB64,
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts valid organization matters with unique X25519 recipient_envelopes", () => {
    const parsed = createMatterSchema.safeParse({
      matter_id: MATTER_UUID,
      organization_id: ORG_UUID,
      encrypted_matter_meta: validMetaB64,
      recipient_envelopes: [
        {
          user_id: USER_1_UUID,
          recipient_key_version: 1,
          ephemeral_public_key: validPubKeyB64,
          wrapped_matter_key: validWrappedKeyB64,
        },
        {
          user_id: USER_2_UUID,
          ephemeral_public_key: validPubKeyB64,
          wrapped_matter_key: validWrappedKeyB64,
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects mismatched org/personal envelope rules, duplicates, and bad byte lengths", () => {
    const orgWithoutEnvelopes = createMatterSchema.safeParse({
      matter_id: MATTER_UUID,
      organization_id: ORG_UUID,
      encrypted_matter_meta: validMetaB64,
    });
    expect(orgWithoutEnvelopes.success).toBe(false);

    const personalWithEnvelopes = createMatterSchema.safeParse({
      matter_id: MATTER_UUID,
      organization_id: null,
      encrypted_matter_meta: validMetaB64,
      recipient_envelopes: [
        {
          user_id: USER_1_UUID,
          ephemeral_public_key: validPubKeyB64,
          wrapped_matter_key: validWrappedKeyB64,
        },
      ],
    });
    expect(personalWithEnvelopes.success).toBe(false);

    const duplicateEnvelope = createMatterSchema.safeParse({
      matter_id: MATTER_UUID,
      organization_id: ORG_UUID,
      encrypted_matter_meta: validMetaB64,
      recipient_envelopes: [
        {
          user_id: USER_1_UUID,
          ephemeral_public_key: validPubKeyB64,
          wrapped_matter_key: validWrappedKeyB64,
        },
        {
          user_id: USER_1_UUID,
          ephemeral_public_key: validPubKeyB64,
          wrapped_matter_key: validWrappedKeyB64,
        },
      ],
    });
    expect(duplicateEnvelope.success).toBe(false);

    const badKeyLength = createMatterSchema.safeParse({
      matter_id: MATTER_UUID,
      organization_id: ORG_UUID,
      encrypted_matter_meta: validMetaB64,
      recipient_envelopes: [
        {
          user_id: USER_1_UUID,
          ephemeral_public_key: b64Bytes(16),
          wrapped_matter_key: validWrappedKeyB64,
        },
      ],
    });
    expect(badKeyLength.success).toBe(false);
  });

  it("validates updateMatterSchema requires at least one updatable field", () => {
    expect(updateMatterSchema.safeParse({}).success).toBe(false);
    expect(updateMatterSchema.safeParse({ status: "closed" }).success).toBe(true);
    expect(
      updateMatterSchema.safeParse({ encrypted_matter_meta: validMetaB64 })
        .success,
    ).toBe(true);
  });
});
