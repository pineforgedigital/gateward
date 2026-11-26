import { importIdentityPrivateKey, X25519_PUBLIC_KEY_BYTES } from "./account";
import { type RecipientPublicKeyInput } from "./asymmetric";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_TAG_BYTES,
  assertTransferUuid,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  MTK_BYTES,
  textDecoder,
  textEncoder,
  toBufferSource,
} from "./constants";

export const MATTER_KEY_BYTES = MTK_BYTES; // 32 bytes (256-bit)
export const MATTER_WRAPPED_KEY_BYTES =
  AES_GCM_IV_BYTES + MATTER_KEY_BYTES + AES_GCM_TAG_BYTES; // 60 bytes

export const HKDF_INFO_MATTER_META = "gateward-v1-matter-meta";
export const HKDF_INFO_MATTER_KEY_WRAP = "gateward-v1-matter-key-wrap";
export const MATTER_META_KEK_AAD_PREFIX = "gateward-v1-matter-meta-kek:";
export const MATTER_META_ORG_AAD_PREFIX = "gateward-v1-matter-meta:";

export const MATTER_TITLE_MAX_CHARS = 120;
export const MATTER_CLIENT_REF_MAX_CHARS = 80;
export const MATTER_NOTES_MAX_CHARS = 1000;

export interface MatterMetadataPayload {
  version: 1;
  title: string;
  clientRef?: string;
  notes?: string;
}

export interface WrappedMemberMatterKeyResult {
  readonly userId: string;
  readonly keyVersion?: number;
  readonly ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  readonly wrappedMatterKey: Uint8Array<ArrayBuffer>;
}

/**
 * Validates and normalizes zero-knowledge matter metadata before encryption.
 */
export function normalizeMatterMetadata(
  payload: MatterMetadataPayload,
): MatterMetadataPayload {
  if (payload.version !== 1) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Unsupported matter metadata version.",
    );
  }
  const title = typeof payload.title === "string" ? payload.title.trim() : "";
  if (title.length === 0 || title.length > MATTER_TITLE_MAX_CHARS) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Matter title must be 1-${MATTER_TITLE_MAX_CHARS} characters.`,
    );
  }
  const clientRef =
    typeof payload.clientRef === "string" ? payload.clientRef.trim() : "";
  if (clientRef.length > MATTER_CLIENT_REF_MAX_CHARS) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Client reference must be ${MATTER_CLIENT_REF_MAX_CHARS} characters or fewer.`,
    );
  }
  const notes = typeof payload.notes === "string" ? payload.notes.trim() : "";
  if (notes.length > MATTER_NOTES_MAX_CHARS) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Matter notes must be ${MATTER_NOTES_MAX_CHARS} characters or fewer.`,
    );
  }

  return {
    version: 1,
    title,
    ...(clientRef.length > 0 ? { clientRef } : {}),
    ...(notes.length > 0 ? { notes } : {}),
  };
}

function parseMatterMetadataBytes(
  plaintext: Uint8Array,
): MatterMetadataPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(plaintext));
  } catch {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Matter metadata payload is not valid JSON.",
    );
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Matter metadata payload must be an object.",
    );
  }
  return normalizeMatterMetadata(parsed as MatterMetadataPayload);
}

/**
 * Builds AES-256-GCM AAD binding personal matter metadata strictly to `(matterId, userId)`.
 */
export function buildPersonalMatterAad(
  matterId: string,
  userId: string,
): Uint8Array<ArrayBuffer> {
  assertTransferUuid(matterId);
  assertTransferUuid(userId);
  return textEncoder.encode(`${MATTER_META_KEK_AAD_PREFIX}${matterId}:${userId}`);
}

/**
 * Encrypts personal matter metadata strictly under the user's local PBKDF2 KEK.
 */
export async function encryptPersonalMatterMeta(
  payload: MatterMetadataPayload,
  kek: CryptoKey,
  matterId: string,
  userId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const normalized = normalizeMatterMetadata(payload);
  const aad = buildPersonalMatterAad(matterId, userId);
  return encryptAesGcm(
    kek,
    textEncoder.encode(JSON.stringify(normalized)),
    aad,
  );
}

/**
 * Decrypts personal matter metadata using the user's local PBKDF2 KEK.
 */
export async function decryptPersonalMatterMeta(
  ciphertextBlob: Uint8Array,
  kek: CryptoKey,
  matterId: string,
  userId: string,
): Promise<MatterMetadataPayload> {
  const aad = buildPersonalMatterAad(matterId, userId);
  const plaintext = await decryptAesGcm(
    kek,
    ciphertextBlob,
    aad,
    "INVALID_METADATA",
    "Personal matter metadata",
  );
  return parseMatterMetadataBytes(plaintext);
}

/**
 * Generates a fresh 256-bit zero-knowledge organization matter key.
 */
export function generateMatterKey(): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(MATTER_KEY_BYTES));
}

/**
 * Derives the AES-256-GCM key used to encrypt organization matter metadata.
 */
export async function deriveMatterMetaKey(
  matterKey: Uint8Array,
  matterId: string,
): Promise<CryptoKey> {
  assertTransferUuid(matterId);
  if (matterKey.byteLength !== MATTER_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `matterKey must be exactly ${MATTER_KEY_BYTES} bytes.`,
    );
  }
  const hkdfBase = await globalThis.crypto.subtle.importKey(
    "raw",
    toBufferSource(matterKey),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: textEncoder.encode(matterId),
      info: textEncoder.encode(HKDF_INFO_MATTER_META),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Encrypts organization matter metadata under `deriveMatterMetaKey(matterKey, matterId)`.
 */
export async function encryptOrgMatterMeta(
  payload: MatterMetadataPayload,
  matterKey: Uint8Array,
  matterId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const normalized = normalizeMatterMetadata(payload);
  const metaKey = await deriveMatterMetaKey(matterKey, matterId);
  const aad = textEncoder.encode(`${MATTER_META_ORG_AAD_PREFIX}${matterId}`);
  return encryptAesGcm(
    metaKey,
    textEncoder.encode(JSON.stringify(normalized)),
    aad,
  );
}

/**
 * Decrypts organization matter metadata under `deriveMatterMetaKey(matterKey, matterId)`.
 */
export async function decryptOrgMatterMeta(
  ciphertextBlob: Uint8Array,
  matterKey: Uint8Array,
  matterId: string,
): Promise<MatterMetadataPayload> {
  const metaKey = await deriveMatterMetaKey(matterKey, matterId);
  const aad = textEncoder.encode(`${MATTER_META_ORG_AAD_PREFIX}${matterId}`);
  const plaintext = await decryptAesGcm(
    metaKey,
    ciphertextBlob,
    aad,
    "INVALID_METADATA",
    "Organization matter metadata",
  );
  return parseMatterMetadataBytes(plaintext);
}

async function deriveMatterWrapAesKey(
  sharedSecretBytes: Uint8Array,
  matterId: string,
  usages: ("encrypt" | "decrypt")[],
): Promise<CryptoKey> {
  const hkdfBase = await globalThis.crypto.subtle.importKey(
    "raw",
    toBufferSource(sharedSecretBytes),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: textEncoder.encode(matterId),
      info: textEncoder.encode(HKDF_INFO_MATTER_KEY_WRAP),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    usages,
  );
}

/**
 * Wraps the 256-bit organization `matterKey` cleanly for a single org member's X25519 key.
 */
export async function wrapMatterKeyForMember(
  matterKey: Uint8Array,
  recipientPublicKeyBytes: Uint8Array,
  matterId: string,
  recipientUserId: string,
): Promise<{
  ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  wrappedMatterKey: Uint8Array<ArrayBuffer>;
}> {
  assertTransferUuid(matterId);
  assertTransferUuid(recipientUserId);
  if (matterKey.byteLength !== MATTER_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `matterKey must be exactly ${MATTER_KEY_BYTES} bytes.`,
    );
  }
  if (recipientPublicKeyBytes.byteLength !== X25519_PUBLIC_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Recipient X25519 public key must be ${X25519_PUBLIC_KEY_BYTES} bytes.`,
    );
  }

  const generated = await globalThis.crypto.subtle.generateKey(
    { name: "X25519" },
    true,
    ["deriveBits"],
  );
  if (
    typeof generated !== "object" ||
    generated === null ||
    !("publicKey" in generated) ||
    !("privateKey" in generated)
  ) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "X25519 ephemeral key generation failed.",
    );
  }

  const recipientPub = await globalThis.crypto.subtle.importKey(
    "raw",
    toBufferSource(recipientPublicKeyBytes),
    { name: "X25519" },
    false,
    [],
  );

  const [ephemeralPubRaw, sharedBits] = await Promise.all([
    globalThis.crypto.subtle.exportKey("raw", generated.publicKey),
    globalThis.crypto.subtle.deriveBits(
      { name: "X25519", public: recipientPub },
      generated.privateKey,
      256,
    ),
  ]);

  const sharedBytes = new Uint8Array(sharedBits);
  try {
    const wrapKey = await deriveMatterWrapAesKey(sharedBytes, matterId, [
      "encrypt",
    ]);
    const wrappedMatterKey = await encryptAesGcm(
      wrapKey,
      matterKey,
      textEncoder.encode(`${matterId}:${recipientUserId}`),
    );
    return {
      ephemeralPublicKey: new Uint8Array(ephemeralPubRaw),
      wrappedMatterKey,
    };
  } finally {
    sharedBytes.fill(0);
  }
}

/**
 * Wraps the organization `matterKey` independently for every active org member.
 */
export async function wrapMatterKeyForMembers(
  matterKey: Uint8Array,
  recipients: readonly RecipientPublicKeyInput[],
  matterId: string,
): Promise<WrappedMemberMatterKeyResult[]> {
  if (recipients.length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "At least one recipient public key is required.",
    );
  }
  const seen = new Set<string>();
  const results: WrappedMemberMatterKeyResult[] = [];
  for (const r of recipients) {
    if (seen.has(r.userId)) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        `Duplicate member envelope target: ${r.userId}`,
      );
    }
    seen.add(r.userId);
    const wrapped = await wrapMatterKeyForMember(
      matterKey,
      r.publicKey,
      matterId,
      r.userId,
    );
    results.push({
      userId: r.userId,
      ...(r.keyVersion !== undefined ? { keyVersion: r.keyVersion } : {}),
      ...wrapped,
    });
  }
  return results;
}

/**
 * Unwraps a 256-bit organization `matterKey` using the member's X25519 private key.
 */
export async function unwrapMatterKeyForMember(
  wrappedMatterKey: Uint8Array,
  ephemeralPublicKeyBytes: Uint8Array,
  recipientPrivateKeyPkcs8: Uint8Array,
  matterId: string,
  recipientUserId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(matterId);
  assertTransferUuid(recipientUserId);
  if (wrappedMatterKey.byteLength !== MATTER_WRAPPED_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Wrapped matter key must be ${MATTER_WRAPPED_KEY_BYTES} bytes.`,
    );
  }
  if (ephemeralPublicKeyBytes.byteLength !== X25519_PUBLIC_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Ephemeral public key must be ${X25519_PUBLIC_KEY_BYTES} bytes.`,
    );
  }

  const [privateKey, ephPub] = await Promise.all([
    importIdentityPrivateKey(recipientPrivateKeyPkcs8, false),
    globalThis.crypto.subtle.importKey(
      "raw",
      toBufferSource(ephemeralPublicKeyBytes),
      { name: "X25519" },
      false,
      [],
    ),
  ]);

  const sharedBits = await globalThis.crypto.subtle.deriveBits(
    { name: "X25519", public: ephPub },
    privateKey,
    256,
  );
  const sharedBytes = new Uint8Array(sharedBits);
  try {
    const wrapKey = await deriveMatterWrapAesKey(sharedBytes, matterId, [
      "decrypt",
    ]);
    return await decryptAesGcm(
      wrapKey,
      wrappedMatterKey,
      textEncoder.encode(`${matterId}:${recipientUserId}`),
      "INVALID_KEY",
      "Wrapped organization matter key",
    );
  } finally {
    sharedBytes.fill(0);
  }
}
