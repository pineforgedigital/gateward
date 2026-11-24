import {
  generateIdentityKeyPair,
  importIdentityPrivateKey,
  X25519_PUBLIC_KEY_BYTES,
} from "./account";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_OVERHEAD_BYTES,
  AES_GCM_TAG_BITS,
  assertTransferUuid,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  textDecoder,
  textEncoder,
  toBufferSource,
} from "./constants";

export const HKDF_INFO_RECIPIENT_ACK = "gateward-v1-recipient-ack";
export const RECIPIENT_ACK_AAD_PREFIX = "gateward-v1-recipient-ack:";
export const RECIPIENT_ACK_MAX_CHARS = 500;
export const RECIPIENT_ACK_MAX_UTF8_BYTES = 2000;
export const RECIPIENT_ACK_MIN_WIRE_BYTES = AES_GCM_OVERHEAD_BYTES + 1; // 29 bytes
export const RECIPIENT_ACK_MAX_WIRE_BYTES =
  AES_GCM_OVERHEAD_BYTES + RECIPIENT_ACK_MAX_UTF8_BYTES; // 2028 bytes

export interface EncryptedRecipientAck {
  readonly ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  readonly encryptedAck: Uint8Array<ArrayBuffer>;
}

export interface DeterministicAckOptions {
  readonly ephemeralPrivateKeyPkcs8?: Uint8Array;
  readonly ephemeralPublicKey?: Uint8Array;
  readonly iv?: Uint8Array;
}

/**
 * Builds the AES-256-GCM AAD binding an encrypted recipient acknowledgement to `transferUuid`.
 */
export function buildRecipientAckAad(
  transferUuid: string,
): Uint8Array<ArrayBuffer> {
  assertTransferUuid(transferUuid);
  return textEncoder.encode(`${RECIPIENT_ACK_AAD_PREFIX}${transferUuid}`);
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
    throw new GatewardCryptoError("INVALID_KEY", "Invalid X25519 public key.");
  }
}

async function deriveRecipientAckAesKey(
  sharedSecret: Uint8Array<ArrayBuffer>,
  transferUuid: string,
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
      info: textEncoder.encode(HKDF_INFO_RECIPIENT_ACK),
    },
    hkdfBaseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Encrypts a short recipient confirmation note (1..500 chars) under the sender's
 * X25519 public key using a fresh ephemeral X25519 keypair + HKDF-SHA-256 + AES-256-GCM.
 */
export async function encryptRecipientAck(
  message: string,
  senderPublicKey: Uint8Array,
  transferUuid: string,
  options?: DeterministicAckOptions,
): Promise<EncryptedRecipientAck> {
  assertTransferUuid(transferUuid);
  const trimmed = message.trim();
  if (trimmed.length === 0 || trimmed.length > RECIPIENT_ACK_MAX_CHARS) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Acknowledgement note must be between 1 and ${RECIPIENT_ACK_MAX_CHARS} characters.`,
    );
  }

  const plaintextBytes = textEncoder.encode(trimmed);
  if (plaintextBytes.byteLength > RECIPIENT_ACK_MAX_UTF8_BYTES) {
    plaintextBytes.fill(0);
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Acknowledgement note exceeds ${RECIPIENT_ACK_MAX_UTF8_BYTES} UTF-8 bytes.`,
    );
  }

  let ephPrivateCopy: Uint8Array<ArrayBuffer> | null = null;
  let sharedSecret: Uint8Array<ArrayBuffer> | null = null;

  try {
    const senderPubKey = await importX25519PublicKey(senderPublicKey);
    let ephPublicOut: Uint8Array<ArrayBuffer>;

    if (options?.ephemeralPrivateKeyPkcs8 || options?.ephemeralPublicKey) {
      if (!options.ephemeralPrivateKeyPkcs8 || !options.ephemeralPublicKey) {
        throw new GatewardCryptoError(
          "INVALID_KEY",
          "Deterministic ack options require both ephemeralPrivateKeyPkcs8 and ephemeralPublicKey.",
        );
      }
      ephPrivateCopy = new Uint8Array(options.ephemeralPrivateKeyPkcs8);
      ephPublicOut = new Uint8Array(options.ephemeralPublicKey);
      if (ephPublicOut.byteLength !== X25519_PUBLIC_KEY_BYTES) {
        throw new GatewardCryptoError(
          "INVALID_KEY",
          `X25519 public key must be ${X25519_PUBLIC_KEY_BYTES} bytes.`,
        );
      }
    } else {
      const generated = await generateIdentityKeyPair();
      ephPrivateCopy = generated.privateKeyPkcs8;
      ephPublicOut = generated.publicKey;
    }

    const ephPrivateKey = await importIdentityPrivateKey(ephPrivateCopy, false);
    const sharedBits = await globalThis.crypto.subtle.deriveBits(
      { name: "X25519", public: senderPubKey },
      ephPrivateKey,
      256,
    );
    sharedSecret = new Uint8Array(sharedBits);

    const aesKey = await deriveRecipientAckAesKey(sharedSecret, transferUuid);
    const aad = buildRecipientAckAad(transferUuid);

    let encryptedAck: Uint8Array<ArrayBuffer>;
    if (options?.iv) {
      if (options.iv.byteLength !== AES_GCM_IV_BYTES) {
        throw new GatewardCryptoError(
          "INVALID_KEY",
          `AES-GCM IV must be ${AES_GCM_IV_BYTES} bytes.`,
        );
      }
      const ivCopy = new Uint8Array(options.iv);
      const cipherBuffer = await globalThis.crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv: ivCopy,
          additionalData: aad,
          tagLength: AES_GCM_TAG_BITS,
        },
        aesKey,
        plaintextBytes,
      );
      const cipherBytes = new Uint8Array(cipherBuffer);
      encryptedAck = new Uint8Array(ivCopy.byteLength + cipherBytes.byteLength);
      encryptedAck.set(ivCopy, 0);
      encryptedAck.set(cipherBytes, ivCopy.byteLength);
    } else {
      encryptedAck = await encryptAesGcm(aesKey, plaintextBytes, aad);
    }

    return {
      ephemeralPublicKey: ephPublicOut,
      encryptedAck,
    };
  } finally {
    plaintextBytes.fill(0);
    if (ephPrivateCopy) {
      ephPrivateCopy.fill(0);
    }
    if (sharedSecret) {
      sharedSecret.fill(0);
    }
  }
}

/**
 * Decrypts an accountless recipient acknowledgement note in sender RAM using X25519 + HKDF-SHA-256.
 */
export async function decryptRecipientAck(
  ephemeralPublicKey: Uint8Array,
  encryptedAck: Uint8Array,
  senderPrivateKey: Uint8Array | CryptoKey,
  transferUuid: string,
): Promise<string> {
  assertTransferUuid(transferUuid);
  if (
    encryptedAck.byteLength < RECIPIENT_ACK_MIN_WIRE_BYTES ||
    encryptedAck.byteLength > RECIPIENT_ACK_MAX_WIRE_BYTES
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Encrypted acknowledgement payload has invalid length.",
    );
  }

  let sharedSecret: Uint8Array<ArrayBuffer> | null = null;
  let plaintextBytes: Uint8Array<ArrayBuffer> | null = null;

  try {
    const [ephPubKey, privKey] = await Promise.all([
      importX25519PublicKey(ephemeralPublicKey),
      senderPrivateKey instanceof Uint8Array
        ? importIdentityPrivateKey(senderPrivateKey, false)
        : Promise.resolve(senderPrivateKey),
    ]);

    const sharedBits = await globalThis.crypto.subtle.deriveBits(
      { name: "X25519", public: ephPubKey },
      privKey,
      256,
    );
    sharedSecret = new Uint8Array(sharedBits);

    const aesKey = await deriveRecipientAckAesKey(sharedSecret, transferUuid);
    const aad = buildRecipientAckAad(transferUuid);
    plaintextBytes = await decryptAesGcm(
      aesKey,
      encryptedAck,
      aad,
      "INVALID_KEY",
      "Encrypted acknowledgement",
    );

    const message = textDecoder.decode(plaintextBytes).trim();
    if (message.length === 0 || message.length > RECIPIENT_ACK_MAX_CHARS) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Decrypted acknowledgement message has invalid length.",
      );
    }

    return message;
  } finally {
    if (sharedSecret) {
      sharedSecret.fill(0);
    }
    if (plaintextBytes) {
      plaintextBytes.fill(0);
    }
  }
}
