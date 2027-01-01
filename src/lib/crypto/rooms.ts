import {
  generateIdentityKeyPair,
  importIdentityPrivateKey,
  X25519_PUBLIC_KEY_BYTES,
} from "./account";
import {
  type DeterministicWrapOptions,
  type RecipientPublicKeyInput,
} from "./asymmetric";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_OVERHEAD_BYTES,
  AES_GCM_TAG_BITS,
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
import { decodeBase64Url, encodeBase64Url } from "./encoding";
import {
  type TransferBundleMetadata,
  type TransferMetadataV1,
} from "./metadata";
import { PIN_KEY_BYTES } from "./pin";

export const ROOM_KEY_BYTES = MTK_BYTES; // 32 bytes (256-bit)
export const ROOM_ACCESS_VERIFIER_BYTES = 32;
export const ROOM_WRAPPED_KEY_BYTES =
  AES_GCM_IV_BYTES + ROOM_KEY_BYTES + AES_GCM_TAG_BYTES; // 60 bytes
export const ROOM_WRAPPED_KEY_PIN_BYTES =
  AES_GCM_IV_BYTES + ROOM_KEY_BYTES + PIN_KEY_BYTES + AES_GCM_TAG_BYTES; // 92 bytes
export const ROOM_WRAPPED_PIN_KEY_BYTES =
  AES_GCM_IV_BYTES + PIN_KEY_BYTES + AES_GCM_TAG_BYTES; // 60 bytes

export const HKDF_INFO_ROOM_AUTH = "gateward-v1-room-auth";
export const HKDF_INFO_ROOM_META = "gateward-v1-room-meta";
export const HKDF_INFO_ROOM_KEY_WRAP = "gateward-v1-room-key-wrap";
export const HKDF_INFO_ROOM_PIN_WRAP = "gateward-v1-room-pin-wrap";
export const HKDF_INFO_ROOM_ITEM_META = "gateward-v1-room-item-meta";
export const HKDF_INFO_ROOM_ITEM_PAYLOAD = "gateward-v1-room-item-payload";

export const ROOM_META_AAD_PREFIX = "gateward-v1-room-meta:";
export const ROOM_PIN_WRAP_AAD_PREFIX = "gateward-v1-room-pin-wrap:";
export const ROOM_ITEM_META_AAD_PREFIX = "gateward-v1-room-item-meta:";
export const ROOM_NOTE_AAD_PREFIX = "gateward-v1-room-note:";

export const ROOM_TITLE_MAX_CHARS = 120;
export const ROOM_DESCRIPTION_MAX_CHARS = 500;
export const ROOM_NOTE_MAX_CHARS = 8_000;
export const ROOM_AUTHOR_LABEL_MAX_CHARS = 60;

export interface RoomMetadataPayload {
  version: 1;
  title: string;
  description?: string;
}

export interface RoomNoteItemMetadata {
  version: 1;
  kind: "note";
  originalSizeBytes: number;
  authorLabel?: string;
}

export type RoomFileItemMetadata = (TransferMetadataV1 | TransferBundleMetadata) & {
  authorLabel?: string;
};

export type RoomItemMetadata = RoomNoteItemMetadata | RoomFileItemMetadata;

export interface RoomItemSubkeys {
  readonly itemMetaKey: CryptoKey;
  readonly itemPayloadKey: CryptoKey;
}

export interface WrappedRoomKeyResult {
  readonly ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  readonly wrappedRoomKey: Uint8Array<ArrayBuffer>;
}

export interface WrappedMemberRoomKeyResult extends WrappedRoomKeyResult {
  readonly userId: string;
  readonly keyVersion?: number;
}

export interface UnwrappedRoomKeyMaterial {
  readonly roomKey: Uint8Array<ArrayBuffer>;
  readonly pinKey?: Uint8Array<ArrayBuffer>;
}

function concatRoomIkm(
  roomKey: Uint8Array,
  pinKey?: Uint8Array,
): Uint8Array<ArrayBuffer> {
  if (roomKey.byteLength !== ROOM_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `roomKey must be exactly ${ROOM_KEY_BYTES} bytes.`,
    );
  }
  if (pinKey !== undefined && pinKey.byteLength !== PIN_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `pinKey must be exactly ${PIN_KEY_BYTES} bytes.`,
    );
  }
  const combined = new Uint8Array(
    ROOM_KEY_BYTES + (pinKey ? PIN_KEY_BYTES : 0),
  );
  combined.set(roomKey, 0);
  if (pinKey) {
    combined.set(pinKey, ROOM_KEY_BYTES);
  }
  return combined;
}

async function encryptWithOptionalDeterministicIv(
  key: CryptoKey,
  plaintext: Uint8Array,
  aad: Uint8Array<ArrayBuffer>,
  deterministicIv?: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!deterministicIv) {
    return encryptAesGcm(key, plaintext, aad);
  }
  if (deterministicIv.byteLength !== AES_GCM_IV_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Deterministic IV must be ${AES_GCM_IV_BYTES} bytes.`,
    );
  }
  const iv = toBufferSource(deterministicIv);
  const encryptedBuf = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: aad,
      tagLength: AES_GCM_TAG_BITS,
    },
    key,
    toBufferSource(plaintext),
  );
  const ciphertext = new Uint8Array(encryptedBuf);
  const packed = new Uint8Array(AES_GCM_IV_BYTES + ciphertext.byteLength);
  packed.set(iv, 0);
  packed.set(ciphertext, AES_GCM_IV_BYTES);
  return packed;
}

/**
 * Generates a fresh 256-bit zero-knowledge exchange room root key (`#<roomKey>`).
 */
export function generateRoomKey(): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(ROOM_KEY_BYTES));
}

export function encodeRoomKey(roomKey: Uint8Array): string {
  if (roomKey.byteLength !== ROOM_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `roomKey must be exactly ${ROOM_KEY_BYTES} bytes.`,
    );
  }
  return encodeBase64Url(roomKey);
}

export function decodeRoomKey(encoded: string): Uint8Array<ArrayBuffer> {
  const bytes = decodeBase64Url(encoded.trim());
  if (bytes.byteLength !== ROOM_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Decoded roomKey must be ${ROOM_KEY_BYTES} bytes.`,
    );
  }
  return bytes;
}

/**
 * Derives a 32-byte Knowledge-of-Key verifier sent to `/api/rooms` & `/api/rooms/[id]/access`
 * so anyone holding `/r/<uuid>` without `#<roomKey>` (and PIN) cannot access or spam the room.
 */
export async function deriveRoomAccessVerifier(
  roomKey: Uint8Array,
  roomId: string,
  pinKey?: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(roomId);
  const ikm = concatRoomIkm(roomKey, pinKey);
  try {
    const baseKey = await globalThis.crypto.subtle.importKey(
      "raw",
      ikm,
      "HKDF",
      false,
      ["deriveBits"],
    );
    const bits = await globalThis.crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: textEncoder.encode(roomId),
        info: textEncoder.encode(HKDF_INFO_ROOM_AUTH),
      },
      baseKey,
      ROOM_ACCESS_VERIFIER_BYTES * 8,
    );
    return new Uint8Array(bits);
  } finally {
    ikm.fill(0);
  }
}

/**
 * Derives the AES-256-GCM key protecting `exchange_rooms.encrypted_room_meta`.
 */
export async function deriveRoomMetaKey(
  roomKey: Uint8Array,
  roomId: string,
  pinKey?: Uint8Array,
): Promise<CryptoKey> {
  assertTransferUuid(roomId);
  const ikm = concatRoomIkm(roomKey, pinKey);
  try {
    const baseKey = await globalThis.crypto.subtle.importKey(
      "raw",
      ikm,
      "HKDF",
      false,
      ["deriveKey"],
    );
    return await globalThis.crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: textEncoder.encode(roomId),
        info: textEncoder.encode(HKDF_INFO_ROOM_META),
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    ikm.fill(0);
  }
}

export async function encryptRoomMetadata(
  meta: RoomMetadataPayload,
  roomKey: Uint8Array,
  roomId: string,
  pinKey?: Uint8Array,
  deterministicIv?: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(roomId);
  const title = meta.title.trim();
  if (!title || title.length > ROOM_TITLE_MAX_CHARS) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Room title must be between 1 and ${ROOM_TITLE_MAX_CHARS} characters.`,
    );
  }
  const description = meta.description?.trim();
  if (description && description.length > ROOM_DESCRIPTION_MAX_CHARS) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Room description must be ${ROOM_DESCRIPTION_MAX_CHARS} characters or fewer.`,
    );
  }
  const normalized: RoomMetadataPayload = {
    version: 1,
    title,
    ...(description ? { description } : {}),
  };

  const key = await deriveRoomMetaKey(roomKey, roomId, pinKey);
  const aad = textEncoder.encode(`${ROOM_META_AAD_PREFIX}${roomId}`);
  const plaintext = textEncoder.encode(JSON.stringify(normalized));
  return encryptWithOptionalDeterministicIv(key, plaintext, aad, deterministicIv);
}

export async function decryptRoomMetadata(
  encryptedBlob: Uint8Array,
  roomKey: Uint8Array,
  roomId: string,
  pinKey?: Uint8Array,
): Promise<RoomMetadataPayload> {
  assertTransferUuid(roomId);
  const key = await deriveRoomMetaKey(roomKey, roomId, pinKey);
  const aad = textEncoder.encode(`${ROOM_META_AAD_PREFIX}${roomId}`);
  const plainBytes = await decryptAesGcm(
    key,
    encryptedBlob,
    aad,
    "INVALID_METADATA",
    "Encrypted room metadata",
  );
  const parsed = JSON.parse(textDecoder.decode(plainBytes)) as Partial<RoomMetadataPayload>;
  if (parsed?.version !== 1 || typeof parsed.title !== "string" || !parsed.title.trim()) {
    throw new GatewardCryptoError("INVALID_METADATA", "Malformed room metadata payload.");
  }
  return {
    version: 1,
    title: parsed.title,
    ...(typeof parsed.description === "string" && parsed.description.length > 0
      ? { description: parsed.description }
      : {}),
  };
}

async function deriveRoomEnvelopeWrapKey(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
  roomId: string,
): Promise<CryptoKey> {
  const sharedBits = await globalThis.crypto.subtle.deriveBits(
    { name: "X25519", public: publicKey },
    privateKey,
    256,
  );
  const sharedBytes = new Uint8Array(sharedBits);
  try {
    const ikm = await globalThis.crypto.subtle.importKey(
      "raw",
      sharedBytes,
      "HKDF",
      false,
      ["deriveKey"],
    );
    return await globalThis.crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: textEncoder.encode(roomId),
        info: textEncoder.encode(HKDF_INFO_ROOM_KEY_WRAP),
      },
      ikm,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    sharedBytes.fill(0);
  }
}

function buildRoomWrapAad(
  roomId: string,
  recipientUserId: string,
): Uint8Array<ArrayBuffer> {
  assertTransferUuid(roomId);
  const trimmedUser = recipientUserId.trim();
  if (!trimmedUser) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Recipient user identifier is required for room key wrapping.",
    );
  }
  return textEncoder.encode(`${roomId}:${trimmedUser}`);
}

/**
 * Wraps `roomKey` (or `roomKey || pinKey`, 64 bytes when PIN-protected) for a host/team X25519 key.
 */
export async function wrapRoomKeyForMember(
  roomKey: Uint8Array,
  recipientPublicKey: Uint8Array,
  roomId: string,
  recipientUserId: string,
  pinKey?: Uint8Array,
  options?: DeterministicWrapOptions,
): Promise<WrappedRoomKeyResult> {
  if (recipientPublicKey.byteLength !== X25519_PUBLIC_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Recipient X25519 public key must be ${X25519_PUBLIC_KEY_BYTES} bytes.`,
    );
  }

  const secretPayload = concatRoomIkm(roomKey, pinKey);
  let ephPrivateBytes = options?.ephemeralPrivateKeyPkcs8
    ? new Uint8Array(options.ephemeralPrivateKeyPkcs8)
    : null;
  let ephPublicBytes: Uint8Array<ArrayBuffer>;

  try {
    let ephPrivateKey: CryptoKey;
    if (ephPrivateBytes && options?.ephemeralPublicKey) {
      ephPublicBytes = toBufferSource(options.ephemeralPublicKey);
      ephPrivateKey = await importIdentityPrivateKey(ephPrivateBytes);
    } else {
      const ephPair = await generateIdentityKeyPair();
      ephPublicBytes = ephPair.publicKey;
      ephPrivateBytes = ephPair.privateKeyPkcs8;
      ephPrivateKey = await importIdentityPrivateKey(ephPrivateBytes);
    }

    const recipientPubKey = await globalThis.crypto.subtle.importKey(
      "raw",
      toBufferSource(recipientPublicKey),
      { name: "X25519" },
      false,
      [],
    );

    const wrapKey = await deriveRoomEnvelopeWrapKey(
      ephPrivateKey,
      recipientPubKey,
      roomId,
    );
    const aad = buildRoomWrapAad(roomId, recipientUserId);
    const wrappedRoomKey = await encryptWithOptionalDeterministicIv(
      wrapKey,
      secretPayload,
      aad,
      options?.iv,
    );

    return {
      ephemeralPublicKey: ephPublicBytes,
      wrappedRoomKey,
    };
  } finally {
    secretPayload.fill(0);
    if (ephPrivateBytes) {
      ephPrivateBytes.fill(0);
    }
  }
}

export async function wrapRoomKeyForMembers(
  roomKey: Uint8Array,
  recipients: readonly RecipientPublicKeyInput[],
  roomId: string,
  pinKey?: Uint8Array,
): Promise<WrappedMemberRoomKeyResult[]> {
  if (recipients.length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "At least one recipient is required for room key wrapping.",
    );
  }
  const seenUserIds = new Set<string>();
  const results: WrappedMemberRoomKeyResult[] = [];
  for (const recipient of recipients) {
    const trimmedUserId = recipient.userId.trim();
    if (!trimmedUserId) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        "Recipient userId must be a non-empty string.",
      );
    }
    if (seenUserIds.has(trimmedUserId)) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        `Duplicate recipient userId for room key wrapping: ${trimmedUserId}.`,
      );
    }
    seenUserIds.add(trimmedUserId);
    const wrapped = await wrapRoomKeyForMember(
      roomKey,
      recipient.publicKey,
      roomId,
      trimmedUserId,
      pinKey,
    );
    results.push({
      userId: trimmedUserId,
      ...(recipient.keyVersion !== undefined
        ? { keyVersion: recipient.keyVersion }
        : {}),
      ephemeralPublicKey: wrapped.ephemeralPublicKey,
      wrappedRoomKey: wrapped.wrappedRoomKey,
    });
  }
  return results;
}

export async function unwrapRoomKeyForMember(
  wrappedRoomKey: Uint8Array,
  ephemeralPublicKey: Uint8Array,
  recipientPrivateKeyPkcs8: Uint8Array,
  roomId: string,
  recipientUserId: string,
): Promise<UnwrappedRoomKeyMaterial> {
  if (ephemeralPublicKey.byteLength !== X25519_PUBLIC_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Ephemeral X25519 public key must be ${X25519_PUBLIC_KEY_BYTES} bytes.`,
    );
  }
  if (
    wrappedRoomKey.byteLength !== ROOM_WRAPPED_KEY_BYTES &&
    wrappedRoomKey.byteLength !== ROOM_WRAPPED_KEY_PIN_BYTES
  ) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Wrapped room key must be ${ROOM_WRAPPED_KEY_BYTES} or ${ROOM_WRAPPED_KEY_PIN_BYTES} bytes.`,
    );
  }

  const recipientPrivKey = await importIdentityPrivateKey(recipientPrivateKeyPkcs8);
  const ephPubKey = await globalThis.crypto.subtle.importKey(
    "raw",
    toBufferSource(ephemeralPublicKey),
    { name: "X25519" },
    false,
    [],
  );

  const wrapKey = await deriveRoomEnvelopeWrapKey(
    recipientPrivKey,
    ephPubKey,
    roomId,
  );
  const aad = buildRoomWrapAad(roomId, recipientUserId);
  const plainBytes = await decryptAesGcm(
    wrapKey,
    wrappedRoomKey,
    aad,
    "INVALID_KEY",
    "Wrapped room key envelope",
  );

  if (plainBytes.byteLength === ROOM_KEY_BYTES) {
    return { roomKey: plainBytes };
  }
  if (plainBytes.byteLength === ROOM_KEY_BYTES + PIN_KEY_BYTES) {
    const roomKey = new Uint8Array(ROOM_KEY_BYTES);
    const pinKey = new Uint8Array(PIN_KEY_BYTES);
    roomKey.set(plainBytes.subarray(0, ROOM_KEY_BYTES));
    pinKey.set(plainBytes.subarray(ROOM_KEY_BYTES));
    plainBytes.fill(0);
    return { roomKey, pinKey };
  }

  plainBytes.fill(0);
  throw new GatewardCryptoError(
    "INVALID_KEY",
    "Unwrapped room key material has unexpected length.",
  );
}

/**
 * Derives distinct per-item AES-256-GCM subkeys (`itemMetaKey` and `itemPayloadKey`)
 * cryptographically bound to both `roomId` and `itemId`.
 */
export async function deriveRoomItemKeys(
  roomKey: Uint8Array,
  roomId: string,
  itemId: string,
  pinKey?: Uint8Array,
): Promise<RoomItemSubkeys> {
  assertTransferUuid(roomId);
  assertTransferUuid(itemId);
  const ikm = concatRoomIkm(roomKey, pinKey);
  const itemSalt = textEncoder.encode(`${roomId}:${itemId}`);

  try {
    const baseKey = await globalThis.crypto.subtle.importKey(
      "raw",
      ikm,
      "HKDF",
      false,
      ["deriveKey"],
    );

    const [itemMetaKey, itemPayloadKey] = await Promise.all([
      globalThis.crypto.subtle.deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: itemSalt,
          info: textEncoder.encode(HKDF_INFO_ROOM_ITEM_META),
        },
        baseKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      ),
      globalThis.crypto.subtle.deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: itemSalt,
          info: textEncoder.encode(HKDF_INFO_ROOM_ITEM_PAYLOAD),
        },
        baseKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      ),
    ]);

    return { itemMetaKey, itemPayloadKey };
  } finally {
    ikm.fill(0);
  }
}

export async function encryptRoomItemMetadata(
  metadata: RoomItemMetadata,
  itemMetaKey: CryptoKey,
  roomId: string,
  itemId: string,
  deterministicIv?: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(roomId);
  assertTransferUuid(itemId);
  const aad = textEncoder.encode(
    `${ROOM_ITEM_META_AAD_PREFIX}${roomId}:${itemId}`,
  );
  const plaintext = textEncoder.encode(JSON.stringify(metadata));
  return encryptWithOptionalDeterministicIv(
    itemMetaKey,
    plaintext,
    aad,
    deterministicIv,
  );
}

export async function decryptRoomItemMetadata(
  encryptedBlob: Uint8Array,
  itemMetaKey: CryptoKey,
  roomId: string,
  itemId: string,
): Promise<RoomItemMetadata> {
  assertTransferUuid(roomId);
  assertTransferUuid(itemId);
  const aad = textEncoder.encode(
    `${ROOM_ITEM_META_AAD_PREFIX}${roomId}:${itemId}`,
  );
  const plainBytes = await decryptAesGcm(
    itemMetaKey,
    encryptedBlob,
    aad,
    "INVALID_METADATA",
    "Encrypted room item metadata",
  );
  const parsed = JSON.parse(textDecoder.decode(plainBytes)) as RoomItemMetadata;
  if (!parsed || typeof parsed !== "object" || !("kind" in parsed)) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Malformed room item metadata payload.",
    );
  }
  return parsed;
}

export async function encryptRoomNote(
  noteText: string,
  itemPayloadKey: CryptoKey,
  roomId: string,
  itemId: string,
  deterministicIv?: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(roomId);
  assertTransferUuid(itemId);
  const trimmed = noteText.trim();
  if (!trimmed || trimmed.length > ROOM_NOTE_MAX_CHARS) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Encrypted note must be between 1 and ${ROOM_NOTE_MAX_CHARS} characters.`,
    );
  }
  const aad = textEncoder.encode(`${ROOM_NOTE_AAD_PREFIX}${roomId}:${itemId}`);
  const plaintext = textEncoder.encode(noteText);
  if (plaintext.byteLength < 1 || encryptedLengthCheck(plaintext)) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Encrypted note payload is empty or exceeds size bounds.",
    );
  }
  return encryptWithOptionalDeterministicIv(
    itemPayloadKey,
    plaintext,
    aad,
    deterministicIv,
  );
}

function encryptedLengthCheck(bytes: Uint8Array): boolean {
  return bytes.byteLength > ROOM_NOTE_MAX_CHARS * 4 || AES_GCM_OVERHEAD_BYTES <= 0;
}

export async function decryptRoomNote(
  encryptedBlob: Uint8Array,
  itemPayloadKey: CryptoKey,
  roomId: string,
  itemId: string,
): Promise<string> {
  assertTransferUuid(roomId);
  assertTransferUuid(itemId);
  const aad = textEncoder.encode(`${ROOM_NOTE_AAD_PREFIX}${roomId}:${itemId}`);
  const plainBytes = await decryptAesGcm(
    itemPayloadKey,
    encryptedBlob,
    aad,
    "INVALID_CHUNK",
    "Encrypted room note",
  );
  try {
    return textDecoder.decode(plainBytes);
  } finally {
    plainBytes.fill(0);
  }
}

async function deriveRoomPinWrapKey(
  roomKey: Uint8Array,
  newPinKey: Uint8Array,
  roomId: string,
): Promise<CryptoKey> {
  const ikm = concatRoomIkm(roomKey, newPinKey);
  try {
    const baseKey = await globalThis.crypto.subtle.importKey(
      "raw",
      ikm,
      "HKDF",
      false,
      ["deriveKey"],
    );
    return await globalThis.crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: textEncoder.encode(roomId),
        info: textEncoder.encode(HKDF_INFO_ROOM_PIN_WRAP),
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    ikm.fill(0);
  }
}

/**
 * Wraps the original room content `contentPinKey` under `HKDF(roomKey || newPinKey)` so
 * rotating a room PIN never requires re-encrypting existing notes or S3 file chunks.
 */
export async function wrapContentPinKey(
  roomKey: Uint8Array,
  newPinKey: Uint8Array,
  contentPinKey: Uint8Array,
  roomId: string,
  deterministicIv?: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(roomId);
  if (newPinKey.byteLength !== PIN_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `newPinKey must be exactly ${PIN_KEY_BYTES} bytes.`,
    );
  }
  if (contentPinKey.byteLength !== PIN_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `contentPinKey must be exactly ${PIN_KEY_BYTES} bytes.`,
    );
  }

  const wrapKey = await deriveRoomPinWrapKey(roomKey, newPinKey, roomId);
  const aad = textEncoder.encode(`${ROOM_PIN_WRAP_AAD_PREFIX}${roomId}`);
  return encryptWithOptionalDeterministicIv(
    wrapKey,
    contentPinKey,
    aad,
    deterministicIv,
  );
}

/**
 * Unwraps the original room content `contentPinKey` using `(roomKey, newPinKey)` after PIN rotation.
 */
export async function unwrapContentPinKey(
  roomKey: Uint8Array,
  newPinKey: Uint8Array,
  wrappedBytes: Uint8Array,
  roomId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(roomId);
  if (newPinKey.byteLength !== PIN_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `newPinKey must be exactly ${PIN_KEY_BYTES} bytes.`,
    );
  }
  if (wrappedBytes.byteLength !== ROOM_WRAPPED_PIN_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `wrappedContentPinKey must be ${ROOM_WRAPPED_PIN_KEY_BYTES} bytes.`,
    );
  }

  const wrapKey = await deriveRoomPinWrapKey(roomKey, newPinKey, roomId);
  const aad = textEncoder.encode(`${ROOM_PIN_WRAP_AAD_PREFIX}${roomId}`);
  const plain = await decryptAesGcm(
    wrapKey,
    wrappedBytes,
    aad,
    "INVALID_KEY",
    "Wrapped room PIN key",
  );
  if (plain.byteLength !== PIN_KEY_BYTES) {
    plain.fill(0);
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Unwrapped content PIN key must be ${PIN_KEY_BYTES} bytes.`,
    );
  }
  return plain;
}
