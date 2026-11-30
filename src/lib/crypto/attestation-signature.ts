import {
  generateIdentityKeyPair,
  importIdentityPrivateKey,
  X25519_PUBLIC_KEY_BYTES,
} from "./account";
import { computeBytesSha256Hex } from "./attestation";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_OVERHEAD_BYTES,
  AES_GCM_TAG_BITS,
  assertTransferUuid,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  textEncoder,
  toBufferSource,
} from "./constants";

export const HKDF_INFO_ATTESTATION_SIG = "gateward-v1-attestation-sig";
export const ATTESTATION_SIG_AAD_PREFIX = "gateward-v1-attestation-sig:";
export const ATTESTATION_SIG_MIN_PNG_BYTES = 8;
export const ATTESTATION_SIG_MAX_PNG_BYTES = 65_536;
export const ATTESTATION_SIG_MIN_WIRE_BYTES =
  AES_GCM_OVERHEAD_BYTES + ATTESTATION_SIG_MIN_PNG_BYTES;
export const ATTESTATION_SIG_MAX_WIRE_BYTES =
  AES_GCM_OVERHEAD_BYTES + ATTESTATION_SIG_MAX_PNG_BYTES;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export interface EncryptedAttestationSignature {
  readonly ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  readonly encryptedSignature: Uint8Array<ArrayBuffer>;
}

export interface DeterministicAttestationSigOptions {
  readonly ephemeralPrivateKeyPkcs8?: Uint8Array;
  readonly ephemeralPublicKey?: Uint8Array;
  readonly iv?: Uint8Array;
}

function assertSha256Hex(sha256Hex: string): string {
  const normalized = sha256Hex.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(normalized)) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "signatureSha256Hex must be a 64-character lowercase SHA-256 hex digest.",
    );
  }
  return normalized;
}

function hasPngMagicHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

/**
 * Builds the AES-256-GCM AAD binding an encrypted signature stamp to `transferUuid` and `signatureSha256Hex`.
 */
export function buildAttestationSignatureAad(
  transferUuid: string,
  signatureSha256Hex: string,
): Uint8Array<ArrayBuffer> {
  assertTransferUuid(transferUuid);
  const normalized = assertSha256Hex(signatureSha256Hex);
  return textEncoder.encode(
    `${ATTESTATION_SIG_AAD_PREFIX}${transferUuid}:${normalized}`,
  );
}

async function importX25519PublicKey(
  publicKeyBytes: Uint8Array,
): Promise<CryptoKey> {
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

async function deriveAttestationSigAesKey(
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
      info: textEncoder.encode(HKDF_INFO_ATTESTATION_SIG),
    },
    hkdfBaseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Encrypts a flattened PNG visual signature stamp to the transfer sender's X25519 public key
 * using a fresh ephemeral X25519 keypair + HKDF-SHA-256 + AES-256-GCM bound to `(transferUuid, signatureSha256Hex)`.
 */
export async function encryptAttestationSignature(
  pngBytes: Uint8Array,
  senderPublicKey: Uint8Array,
  transferUuid: string,
  signatureSha256Hex: string,
  options?: DeterministicAttestationSigOptions,
): Promise<EncryptedAttestationSignature> {
  assertTransferUuid(transferUuid);
  const normalizedSha = assertSha256Hex(signatureSha256Hex);

  if (
    pngBytes.byteLength < ATTESTATION_SIG_MIN_PNG_BYTES ||
    pngBytes.byteLength > ATTESTATION_SIG_MAX_PNG_BYTES ||
    !hasPngMagicHeader(pngBytes)
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Visual signature stamp must be a valid PNG between ${ATTESTATION_SIG_MIN_PNG_BYTES} and ${ATTESTATION_SIG_MAX_PNG_BYTES} bytes.`,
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
          "Deterministic options require both ephemeralPrivateKeyPkcs8 and ephemeralPublicKey.",
        );
      }
      ephPrivateCopy = new Uint8Array(options.ephemeralPrivateKeyPkcs8);
      ephPublicOut = new Uint8Array(options.ephemeralPublicKey);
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

    const aesKey = await deriveAttestationSigAesKey(sharedSecret, transferUuid);
    const aad = buildAttestationSignatureAad(transferUuid, normalizedSha);

    let encryptedSignature: Uint8Array<ArrayBuffer>;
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
        toBufferSource(pngBytes),
      );
      const cipherBytes = new Uint8Array(cipherBuffer);
      encryptedSignature = new Uint8Array(
        ivCopy.byteLength + cipherBytes.byteLength,
      );
      encryptedSignature.set(ivCopy, 0);
      encryptedSignature.set(cipherBytes, ivCopy.byteLength);
    } else {
      encryptedSignature = await encryptAesGcm(aesKey, pngBytes, aad);
    }

    return {
      ephemeralPublicKey: ephPublicOut,
      encryptedSignature,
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

/**
 * Decrypts a recipient's visual signature stamp PNG in sender RAM and verifies
 * its SHA-256 digest matches the signed receipt's `signature_sha256_hex`.
 */
export async function decryptAttestationSignature(
  ephemeralPublicKey: Uint8Array,
  encryptedSignature: Uint8Array,
  senderPrivateKey: Uint8Array | CryptoKey,
  transferUuid: string,
  expectedSignatureSha256Hex: string,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(transferUuid);
  const normalizedExpected = assertSha256Hex(expectedSignatureSha256Hex);

  if (
    encryptedSignature.byteLength < ATTESTATION_SIG_MIN_WIRE_BYTES ||
    encryptedSignature.byteLength > ATTESTATION_SIG_MAX_WIRE_BYTES
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Encrypted signature stamp has invalid length.",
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

    const aesKey = await deriveAttestationSigAesKey(sharedSecret, transferUuid);
    const aad = buildAttestationSignatureAad(transferUuid, normalizedExpected);
    plaintextBytes = await decryptAesGcm(
      aesKey,
      encryptedSignature,
      aad,
      "INVALID_KEY",
      "Encrypted signature stamp",
    );

    const actualSha = await computeBytesSha256Hex(plaintextBytes);
    if (actualSha !== normalizedExpected || !hasPngMagicHeader(plaintextBytes)) {
      plaintextBytes.fill(0);
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Decrypted signature stamp failed SHA-256 commitment or PNG verification.",
      );
    }

    return plaintextBytes;
  } finally {
    if (sharedSecret) {
      sharedSecret.fill(0);
    }
  }
}
