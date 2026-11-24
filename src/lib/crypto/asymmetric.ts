import {
  generateIdentityKeyPair,
  importIdentityPrivateKey,
  X25519_PUBLIC_KEY_BYTES,
} from "./account";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_TAG_BITS,
  AES_GCM_TAG_BYTES,
  assertTransferUuid,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  MTK_BYTES,
  textEncoder,
  toBufferSource,
} from "./constants";
import {
  packQuorumShare,
  QUORUM_SHARE_PAYLOAD_BYTES,
  type ShamirShare,
  splitSecret,
  unpackQuorumShare,
} from "./shamir";

export const HKDF_INFO_MTK_WRAP = "gateward-v1-mtk-wrap";
export const HKDF_INFO_MTK_WRAP_MEMBER = "gateward-v1-mtk-wrap-member";
export const HKDF_INFO_QUORUM_SHARE_WRAP = "gateward-v1-quorum-share-wrap";
export const HKDF_INFO_QUORUM_CEREMONY_REWRAP =
  "gateward-v1-quorum-ceremony-rewrap";
export const WRAPPED_MTK_BYTES =
  AES_GCM_IV_BYTES + MTK_BYTES + AES_GCM_TAG_BYTES; // 60 bytes
export const WRAPPED_QUORUM_SHARE_BYTES =
  AES_GCM_IV_BYTES + QUORUM_SHARE_PAYLOAD_BYTES + AES_GCM_TAG_BYTES; // 61 bytes

export interface WrappedMtkResult {
  readonly ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  readonly wrappedMtk: Uint8Array<ArrayBuffer>;
}

export interface DeterministicWrapOptions {
  readonly ephemeralPrivateKeyPkcs8?: Uint8Array;
  readonly ephemeralPublicKey?: Uint8Array;
  readonly iv?: Uint8Array;
}

export interface RecipientPublicKeyInput {
  readonly userId: string;
  readonly publicKey: Uint8Array;
  readonly keyVersion?: number;
}

export interface WrappedMemberMtkResult extends WrappedMtkResult {
  readonly userId: string;
  readonly keyVersion?: number;
}

export interface WrappedQuorumShareResult {
  readonly userId: string;
  readonly shareIndex: number;
  readonly keyVersion?: number;
  readonly ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  readonly wrappedShare: Uint8Array<ArrayBuffer>;
}

export interface RewrappedCeremonyShareResult {
  readonly ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  readonly rewrappedShare: Uint8Array<ArrayBuffer>;
}

export function buildMemberWrapAad(
  transferUuid: string,
  recipientUserId: string,
): Uint8Array<ArrayBuffer> {
  assertTransferUuid(transferUuid);
  const trimmedUserId = recipientUserId.trim();
  if (trimmedUserId.length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Recipient user identifier is required for member key wrapping.",
    );
  }
  return textEncoder.encode(`${transferUuid}:${trimmedUserId}`);
}

export function buildQuorumShareWrapAad(
  transferUuid: string,
  recipientUserId: string,
  shareIndex: number,
): Uint8Array<ArrayBuffer> {
  assertTransferUuid(transferUuid);
  const trimmedUserId = recipientUserId.trim();
  if (trimmedUserId.length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Recipient user identifier is required for quorum share wrapping.",
    );
  }
  if (!Number.isInteger(shareIndex) || shareIndex < 1 || shareIndex > 10) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Quorum share index must be an integer between 1 and 10.",
    );
  }
  return textEncoder.encode(`${transferUuid}:${trimmedUserId}:${shareIndex}`);
}

export function buildQuorumCeremonyRewrapAad(
  transferUuid: string,
  ceremonyId: string,
  approverUserId: string,
): Uint8Array<ArrayBuffer> {
  assertTransferUuid(transferUuid);
  assertTransferUuid(ceremonyId);
  const trimmedApprover = approverUserId.trim();
  if (trimmedApprover.length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Approver user identifier is required for ceremony share rewrapping.",
    );
  }
  return textEncoder.encode(`${transferUuid}:${ceremonyId}:${trimmedApprover}`);
}

async function importX25519PublicKey(publicKeyBytes: Uint8Array): Promise<CryptoKey> {
  if (publicKeyBytes.byteLength !== X25519_PUBLIC_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `X25519 public key must be ${X25519_PUBLIC_KEY_BYTES} bytes.`,
    );
  }

  try {
    return await globalThis.crypto.subtle.importKey(
      "raw",
      toBufferSource(publicKeyBytes),
      { name: "X25519" },
      false,
      [],
    );
  } catch {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Invalid X25519 public key.",
    );
  }
}

async function deriveMtkWrapKey(
  sharedSecret: Uint8Array<ArrayBuffer>,
  transferUuid: string,
  hkdfInfo: string = HKDF_INFO_MTK_WRAP,
): Promise<CryptoKey> {
  const hkdfBaseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    sharedSecret,
    "HKDF",
    false,
    ["deriveKey"],
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: textEncoder.encode(transferUuid),
      info: textEncoder.encode(hkdfInfo),
    },
    hkdfBaseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function wrapPayloadWithAad(
  payload: Uint8Array,
  expectedBytes: number,
  recipientPublicKey: Uint8Array,
  transferUuid: string,
  hkdfInfo: string,
  aad: Uint8Array<ArrayBuffer>,
  options?: DeterministicWrapOptions,
): Promise<{
  ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  ciphertext: Uint8Array<ArrayBuffer>;
}> {
  if (payload.byteLength !== expectedBytes) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Wrapped payload must be ${expectedBytes} bytes.`,
    );
  }
  assertTransferUuid(transferUuid);

  const recipientKey = await importX25519PublicKey(recipientPublicKey);
  let ephPrivateCopy: Uint8Array<ArrayBuffer> | null = null;
  let sharedSecret: Uint8Array<ArrayBuffer> | null = null;

  try {
    let ephPublicKey: Uint8Array<ArrayBuffer>;
    if (options?.ephemeralPrivateKeyPkcs8 || options?.ephemeralPublicKey) {
      if (!options.ephemeralPrivateKeyPkcs8 || !options.ephemeralPublicKey) {
        throw new GatewardCryptoError(
          "INVALID_KEY",
          "Deterministic wrap options require both ephemeralPrivateKeyPkcs8 and ephemeralPublicKey.",
        );
      }
      ephPrivateCopy = new Uint8Array(options.ephemeralPrivateKeyPkcs8);
      ephPublicKey = new Uint8Array(options.ephemeralPublicKey);
    } else {
      const ephemeral = await generateIdentityKeyPair();
      ephPrivateCopy = ephemeral.privateKeyPkcs8;
      ephPublicKey = ephemeral.publicKey;
    }

    const ephPrivateKey = await importIdentityPrivateKey(ephPrivateCopy, false);
    const sharedBits = await globalThis.crypto.subtle.deriveBits(
      { name: "X25519", public: recipientKey },
      ephPrivateKey,
      256,
    );
    sharedSecret = new Uint8Array(sharedBits);

    const wrapKey = await deriveMtkWrapKey(sharedSecret, transferUuid, hkdfInfo);
    let ciphertext: Uint8Array<ArrayBuffer>;
    if (options?.iv) {
      if (options.iv.byteLength !== AES_GCM_IV_BYTES) {
        throw new GatewardCryptoError(
          "INVALID_KEY",
          `AES-GCM IV must be ${AES_GCM_IV_BYTES} bytes.`,
        );
      }
      const ivCopy = new Uint8Array(options.iv);
      const encryptedBuf = await globalThis.crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv: ivCopy,
          additionalData: aad,
          tagLength: AES_GCM_TAG_BITS,
        },
        wrapKey,
        toBufferSource(payload),
      );
      const encryptedBytes = new Uint8Array(encryptedBuf);
      ciphertext = new Uint8Array(ivCopy.byteLength + encryptedBytes.byteLength);
      ciphertext.set(ivCopy, 0);
      ciphertext.set(encryptedBytes, ivCopy.byteLength);
    } else {
      ciphertext = await encryptAesGcm(wrapKey, payload, aad);
    }

    return {
      ephemeralPublicKey: ephPublicKey,
      ciphertext,
    };
  } finally {
    if (ephPrivateCopy) {
      ephPrivateCopy.fill(0);
    }
    if (sharedSecret) {
      sharedSecret.fill(0);
    }
  }
}

async function unwrapPayloadWithAad(
  wrappedPayload: Uint8Array,
  expectedPlainBytes: number,
  ephemeralPublicKey: Uint8Array,
  recipientPrivateKeyPkcs8: Uint8Array,
  transferUuid: string,
  hkdfInfo: string,
  aad: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(transferUuid);

  const [ephPubKey, recipientPrivKey] = await Promise.all([
    importX25519PublicKey(ephemeralPublicKey),
    importIdentityPrivateKey(recipientPrivateKeyPkcs8, false),
  ]);

  let sharedSecret: Uint8Array<ArrayBuffer> | null = null;
  try {
    const sharedBits = await globalThis.crypto.subtle.deriveBits(
      { name: "X25519", public: ephPubKey },
      recipientPrivKey,
      256,
    );
    sharedSecret = new Uint8Array(sharedBits);

    const wrapKey = await deriveMtkWrapKey(sharedSecret, transferUuid, hkdfInfo);
    const plaintext = await decryptAesGcm(
      wrapKey,
      wrappedPayload,
      aad,
      "INVALID_KEY",
      "Wrapped key payload",
    );

    if (plaintext.byteLength !== expectedPlainBytes) {
      plaintext.fill(0);
      throw new GatewardCryptoError(
        "INVALID_KEY",
        `Unwrapped payload has unexpected length (${plaintext.byteLength}).`,
      );
    }
    return plaintext;
  } finally {
    if (sharedSecret) {
      sharedSecret.fill(0);
    }
  }
}

async function wrapMtkWithAad(
  mtk: Uint8Array,
  recipientPublicKey: Uint8Array,
  transferUuid: string,
  hkdfInfo: string,
  aad: Uint8Array<ArrayBuffer>,
): Promise<WrappedMtkResult> {
  const res = await wrapPayloadWithAad(
    mtk,
    MTK_BYTES,
    recipientPublicKey,
    transferUuid,
    hkdfInfo,
    aad,
  );
  return {
    ephemeralPublicKey: res.ephemeralPublicKey,
    wrappedMtk: res.ciphertext,
  };
}

async function unwrapMtkWithAad(
  wrappedMtk: Uint8Array,
  ephemeralPublicKey: Uint8Array,
  recipientPrivateKeyPkcs8: Uint8Array,
  transferUuid: string,
  hkdfInfo: string,
  aad: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  return unwrapPayloadWithAad(
    wrappedMtk,
    MTK_BYTES,
    ephemeralPublicKey,
    recipientPrivateKeyPkcs8,
    transferUuid,
    hkdfInfo,
    aad,
  );
}

/**
 * Generates an ephemeral X25519 keypair, derives an AES-256-GCM wrapping key via
 * `X25519(ephPriv, recipientPubKey)` + `HKDF-SHA-256`, and wraps the 32-byte `MTK`
 * bound to `transferUuid` AAD.
 */
export async function wrapMtkForRecipient(
  mtk: Uint8Array,
  recipientPublicKey: Uint8Array,
  transferUuid: string,
): Promise<WrappedMtkResult> {
  assertTransferUuid(transferUuid);
  return wrapMtkWithAad(
    mtk,
    recipientPublicKey,
    transferUuid,
    HKDF_INFO_MTK_WRAP,
    textEncoder.encode(transferUuid),
  );
}

/**
 * Recomputes `X25519(recipientPrivateKey, ephemeralPublicKey)` + `HKDF-SHA-256`
 * and unwraps the 32-byte `MTK` bound to `transferUuid`.
 */
export async function unwrapMtkForRecipient(
  wrappedMtk: Uint8Array,
  ephemeralPublicKey: Uint8Array,
  recipientPrivateKeyPkcs8: Uint8Array,
  transferUuid: string,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(transferUuid);
  return unwrapMtkWithAad(
    wrappedMtk,
    ephemeralPublicKey,
    recipientPrivateKeyPkcs8,
    transferUuid,
    HKDF_INFO_MTK_WRAP,
    textEncoder.encode(transferUuid),
  );
}

/**
 * Wraps the 32-byte `MTK` for a specific team member with HKDF domain separation
 * and AAD bound to `${transferUuid}:${recipientUserId}` to prevent envelope swapping.
 */
export async function wrapMtkForMember(
  mtk: Uint8Array,
  recipientPublicKey: Uint8Array,
  transferUuid: string,
  recipientUserId: string,
): Promise<WrappedMtkResult> {
  return wrapMtkWithAad(
    mtk,
    recipientPublicKey,
    transferUuid,
    HKDF_INFO_MTK_WRAP_MEMBER,
    buildMemberWrapAad(transferUuid, recipientUserId),
  );
}

/**
 * Unwraps a member-scoped `MTK` envelope bound to `${transferUuid}:${recipientUserId}`.
 */
export async function unwrapMtkForMember(
  wrappedMtk: Uint8Array,
  ephemeralPublicKey: Uint8Array,
  recipientPrivateKeyPkcs8: Uint8Array,
  transferUuid: string,
  recipientUserId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  return unwrapMtkWithAad(
    wrappedMtk,
    ephemeralPublicKey,
    recipientPrivateKeyPkcs8,
    transferUuid,
    HKDF_INFO_MTK_WRAP_MEMBER,
    buildMemberWrapAad(transferUuid, recipientUserId),
  );
}

/**
 * Wraps a single 32-byte `MTK` independently to each active member's X25519 public key.
 */
export async function wrapMtkForRecipients(
  mtk: Uint8Array,
  recipients: readonly RecipientPublicKeyInput[],
  transferUuid: string,
): Promise<WrappedMemberMtkResult[]> {
  if (recipients.length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "At least one active recipient public key is required.",
    );
  }
  const seen = new Set<string>();
  for (const r of recipients) {
    const trimmed = r.userId.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        "Recipient user identifiers must be unique and non-empty.",
      );
    }
    seen.add(trimmed);
  }

  return Promise.all(
    recipients.map(async (recipient) => {
      const wrapped = await wrapMtkForMember(
        mtk,
        recipient.publicKey,
        transferUuid,
        recipient.userId,
      );
      return {
        userId: recipient.userId,
        ...(recipient.keyVersion !== undefined
          ? { keyVersion: recipient.keyVersion }
          : {}),
        ephemeralPublicKey: wrapped.ephemeralPublicKey,
        wrappedMtk: wrapped.wrappedMtk,
      };
    }),
  );
}

/**
 * Wraps a single 33-byte packed Shamir share (`1B index || 32B share`) to a team member's X25519 key.
 */
export async function wrapQuorumShareForMember(
  share: ShamirShare,
  recipientPublicKey: Uint8Array,
  transferUuid: string,
  recipientUserId: string,
  options?: DeterministicWrapOptions,
): Promise<{
  ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  wrappedShare: Uint8Array<ArrayBuffer>;
}> {
  const packed = packQuorumShare(share);
  try {
    const res = await wrapPayloadWithAad(
      packed,
      QUORUM_SHARE_PAYLOAD_BYTES,
      recipientPublicKey,
      transferUuid,
      HKDF_INFO_QUORUM_SHARE_WRAP,
      buildQuorumShareWrapAad(transferUuid, recipientUserId, share.index),
      options,
    );
    return {
      ephemeralPublicKey: res.ephemeralPublicKey,
      wrappedShare: res.ciphertext,
    };
  } finally {
    packed.fill(0);
  }
}

/**
 * Unwraps a member's encrypted Shamir share, asserting share index and member AAD match.
 */
export async function unwrapQuorumShareForMember(
  wrappedShare: Uint8Array,
  ephemeralPublicKey: Uint8Array,
  recipientPrivateKeyPkcs8: Uint8Array,
  transferUuid: string,
  recipientUserId: string,
  expectedShareIndex: number,
): Promise<ShamirShare> {
  const packed = await unwrapPayloadWithAad(
    wrappedShare,
    QUORUM_SHARE_PAYLOAD_BYTES,
    ephemeralPublicKey,
    recipientPrivateKeyPkcs8,
    transferUuid,
    HKDF_INFO_QUORUM_SHARE_WRAP,
    buildQuorumShareWrapAad(transferUuid, recipientUserId, expectedShareIndex),
  );
  try {
    const share = unpackQuorumShare(packed);
    if (share.index !== expectedShareIndex) {
      share.data.fill(0);
      throw new GatewardCryptoError(
        "INVALID_KEY",
        `Quorum share index mismatch (expected ${expectedShareIndex}, got ${share.index}).`,
      );
    }
    return share;
  } finally {
    packed.fill(0);
  }
}

/**
 * Splits `mtk` into M-of-N Shamir shares over GF(256) and wraps each share to each active org member.
 */
export async function wrapQuorumSharesForRecipients(
  mtk: Uint8Array,
  recipients: readonly RecipientPublicKeyInput[],
  threshold: number,
  transferUuid: string,
): Promise<WrappedQuorumShareResult[]> {
  if (mtk.byteLength !== MTK_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Master Transfer Key must be ${MTK_BYTES} bytes.`,
    );
  }
  if (recipients.length < threshold) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Quorum dropbox requires at least ${threshold} active members.`,
    );
  }
  const seen = new Set<string>();
  for (const r of recipients) {
    const trimmed = r.userId.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        "Recipient user identifiers must be unique and non-empty.",
      );
    }
    seen.add(trimmed);
  }

  const shares = splitSecret(mtk, threshold, recipients.length);
  try {
    return await Promise.all(
      recipients.map(async (recipient, idx) => {
        const share = shares[idx]!;
        const wrapped = await wrapQuorumShareForMember(
          share,
          recipient.publicKey,
          transferUuid,
          recipient.userId,
        );
        return {
          userId: recipient.userId,
          shareIndex: share.index,
          ...(recipient.keyVersion !== undefined
            ? { keyVersion: recipient.keyVersion }
            : {}),
          ephemeralPublicKey: wrapped.ephemeralPublicKey,
          wrappedShare: wrapped.wrappedShare,
        };
      }),
    );
  } finally {
    for (const share of shares) {
      share.data.fill(0);
    }
  }
}

/**
 * Peer approver re-wraps their unwrapped Shamir share cleanly to the initiator's
 * ephemeral `ceremonyPublicKey` bound to `${transferUuid}:${ceremonyId}:${approverUserId}`.
 */
export async function rewrapQuorumShareForCeremony(
  share: ShamirShare,
  ceremonyPublicKey: Uint8Array,
  transferUuid: string,
  ceremonyId: string,
  approverUserId: string,
  options?: DeterministicWrapOptions,
): Promise<RewrappedCeremonyShareResult> {
  const packed = packQuorumShare(share);
  try {
    const res = await wrapPayloadWithAad(
      packed,
      QUORUM_SHARE_PAYLOAD_BYTES,
      ceremonyPublicKey,
      transferUuid,
      HKDF_INFO_QUORUM_CEREMONY_REWRAP,
      buildQuorumCeremonyRewrapAad(transferUuid, ceremonyId, approverUserId),
      options,
    );
    return {
      ephemeralPublicKey: res.ephemeralPublicKey,
      rewrappedShare: res.ciphertext,
    };
  } finally {
    packed.fill(0);
  }
}

/**
 * Initiator unwraps a peer approval's re-wrapped Shamir share using the ceremony's ephemeral private key.
 */
export async function unwrapCeremonyQuorumShare(
  rewrappedShare: Uint8Array,
  ephemeralPublicKey: Uint8Array,
  ceremonyPrivateKeyPkcs8: Uint8Array,
  transferUuid: string,
  ceremonyId: string,
  approverUserId: string,
): Promise<ShamirShare> {
  const packed = await unwrapPayloadWithAad(
    rewrappedShare,
    QUORUM_SHARE_PAYLOAD_BYTES,
    ephemeralPublicKey,
    ceremonyPrivateKeyPkcs8,
    transferUuid,
    HKDF_INFO_QUORUM_CEREMONY_REWRAP,
    buildQuorumCeremonyRewrapAad(transferUuid, ceremonyId, approverUserId),
  );
  try {
    return unpackQuorumShare(packed);
  } finally {
    packed.fill(0);
  }
}
