import { hash, verify } from "@node-rs/argon2";
import { AUTH_VERIFIER_BYTES, decodeBase64Url } from "@/lib/crypto";

// OWASP Argon2id baseline from docs/02-CRYPTO-SPEC.md (m=46 MiB, t=1, p=1)
// @node-rs/argon2 exports Algorithm as an ambient const enum (Argon2id = 2).
const ARGON2_OPTIONS = {
  algorithm: 2,
  memoryCost: 47_104, // 46 MiB in KiB
  timeCost: 1,
  parallelism: 1,
  outputLen: 32,
} as const;

function assertValidAuthVerifier(authVerifierBase64Url: string): void {
  const bytes = decodeBase64Url(authVerifierBase64Url);
  if (bytes.byteLength !== AUTH_VERIFIER_BYTES) {
    throw new Error("authVerifier must decode to 32 bytes.");
  }
}

/**
 * Hashes a client-derived 32-byte `authVerifier` (Base64URL) using Argon2id.
 * Passes the validated unpadded Base64URL string (canonical ASCII encoding of the
 * 256-bit verifier) because `@node-rs/argon2`'s `verify` requires valid UTF-8 input.
 * The server never receives or hashes the user's raw password.
 */
export async function hashAuthVerifier(
  authVerifierBase64Url: string,
): Promise<string> {
  assertValidAuthVerifier(authVerifierBase64Url);
  return hash(authVerifierBase64Url, ARGON2_OPTIONS);
}

const DUMMY_ARGON2_INPUT = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
let dummyVerifierHashPromise: Promise<string> | null = null;

async function getDummyVerifierHash(): Promise<string> {
  if (!dummyVerifierHashPromise) {
    dummyVerifierHashPromise = hash(DUMMY_ARGON2_INPUT, ARGON2_OPTIONS).catch(
      (err) => {
        dummyVerifierHashPromise = null;
        throw err;
      },
    );
  }
  return dummyVerifierHashPromise;
}

/**
 * Verifies a client-derived `authVerifier` (Base64URL) against a stored Argon2id hash.
 */
export async function verifyAuthVerifier(
  storedHash: string,
  authVerifierBase64Url: string,
): Promise<boolean> {
  try {
    assertValidAuthVerifier(authVerifierBase64Url);
    return await verify(storedHash, authVerifierBase64Url, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

/**
 * Performs an equivalent-cost dummy Argon2id verification on unknown-user logins
 * to mitigate account-enumeration timing side channels.
 */
export async function verifyDummyAuthVerifier(
  authVerifierBase64Url: string,
): Promise<void> {
  try {
    assertValidAuthVerifier(authVerifierBase64Url);
    const dummyHash = await getDummyVerifierHash();
    await verify(dummyHash, authVerifierBase64Url, ARGON2_OPTIONS);
  } catch {
    // Always discard result; callers always fail authentication afterward.
  }
}

const SIX_DIGIT_OTP_REGEX = /^\d{6}$/;

/**
 * Hashes a 6-digit numeric email verification OTP with Argon2id.
 */
export async function hashOtpCode(code: string): Promise<string> {
  if (!SIX_DIGIT_OTP_REGEX.test(code)) {
    throw new Error("OTP code must be a 6-digit string.");
  }
  return hash(code, ARGON2_OPTIONS);
}

/**
 * Verifies a 6-digit numeric OTP against a stored Argon2id hash.
 */
export async function verifyOtpCode(
  storedHash: string,
  code: string,
): Promise<boolean> {
  if (!SIX_DIGIT_OTP_REGEX.test(code)) {
    return false;
  }
  try {
    return await verify(storedHash, code, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}
