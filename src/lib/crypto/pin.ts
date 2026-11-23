import { GatewardCryptoError, textEncoder, toBufferSource } from "./constants";

export const PIN_KDF_ITERATIONS = 600_000;
export const PIN_SALT_BYTES = 16;
export const PIN_AUTH_VERIFIER_BYTES = 32;
export const PIN_KEY_BYTES = 32;

export interface SplitPinKeys {
  readonly pinAuthVerifier: Uint8Array<ArrayBuffer>;
  readonly pinKey: Uint8Array<ArrayBuffer>;
}

/**
 * Generates a 16-byte random salt for client-side 2FA PIN PBKDF2 key derivation.
 */
export function generatePinSalt(): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(PIN_SALT_BYTES));
}

/**
 * Derives 64 bytes via PBKDF2-HMAC-SHA-256 (600,000 iterations) from a 2FA PIN:
 * - First 32 bytes: `pinAuthVerifier` (sent to server for Argon2id verification)
 * - Second 32 bytes: `pinKey` (stays in browser RAM and mixes into HKDF IKM)
 */
export async function deriveSplitPinKeys(
  pin: string,
  pinSalt: Uint8Array,
  iterations: number = PIN_KDF_ITERATIONS,
): Promise<SplitPinKeys> {
  if (typeof pin !== "string" || pin.length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "PIN must be a non-empty string.",
    );
  }
  if (pinSalt.byteLength !== PIN_SALT_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `PIN salt must be exactly ${PIN_SALT_BYTES} bytes.`,
    );
  }
  if (!Number.isInteger(iterations) || iterations < 100_000) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "PBKDF2 iteration count is below minimum safety threshold.",
    );
  }

  const pinKeyMaterial = await globalThis.crypto.subtle.importKey(
    "raw",
    textEncoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: toBufferSource(pinSalt),
      iterations,
    },
    pinKeyMaterial,
    512,
  );

  const derivedBytes = new Uint8Array(derivedBits);
  try {
    return {
      pinAuthVerifier: new Uint8Array(
        derivedBytes.subarray(0, PIN_AUTH_VERIFIER_BYTES),
      ),
      pinKey: new Uint8Array(
        derivedBytes.subarray(
          PIN_AUTH_VERIFIER_BYTES,
          PIN_AUTH_VERIFIER_BYTES + PIN_KEY_BYTES,
        ),
      ),
    };
  } finally {
    derivedBytes.fill(0);
  }
}
