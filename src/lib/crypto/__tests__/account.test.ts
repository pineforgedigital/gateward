import { describe, expect, it } from "vitest";
import {
  ACCOUNT_KDF_ITERATIONS,
  ACCOUNT_KDF_SALT_BYTES,
  AUTH_VERIFIER_BYTES,
  computePublicKeyFingerprint,
  computeRecoveryProof,
  deriveSplitPasswordKeys,
  formatRecoveryKey,
  GatewardCryptoError,
  generateIdentityKeyPair,
  generateKdfSalt,
  generateRecoveryKey,
  parseRecoveryKey,
  RECOVERY_KEY_BYTES,
  rewrapPrivateKeyWithNewPassword,
  unwrapPrivateKeyWithKek,
  unwrapPrivateKeyWithRecoveryKey,
  wrapPrivateKeyWithKek,
  wrapPrivateKeyWithRecoveryKey,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";

function assertBytesEqual(actual: Uint8Array, expected: Uint8Array): void {
  expect(actual.byteLength).toBe(expected.byteLength);
  for (let i = 0; i < expected.byteLength; i++) {
    if (actual[i] !== expected[i]) {
      throw new Error(`Byte mismatch at index ${i}`);
    }
  }
}

describe("X25519 Identity Keypair & Recovery Key", () => {
  it("generates an X25519 keypair and 64-char SHA-256 fingerprint", async () => {
    const kp1 = await generateIdentityKeyPair();
    const kp2 = await generateIdentityKeyPair();

    expect(kp1.publicKey.byteLength).toBe(X25519_PUBLIC_KEY_BYTES);
    expect(kp1.privateKeyPkcs8.byteLength).toBe(48);
    expect(kp1.publicKey).not.toEqual(kp2.publicKey);

    const fp1 = await computePublicKeyFingerprint(kp1.publicKey);
    const fp2 = await computePublicKeyFingerprint(kp2.publicKey);
    expect(fp1).toMatch(/^[0-9a-f]{64}$/);
    expect(fp1).not.toBe(fp2);
  });

  it("generates and parses GW-XXXX Base32 recovery keys case-insensitively", () => {
    const recovery = generateRecoveryKey();
    expect(recovery.raw.byteLength).toBe(RECOVERY_KEY_BYTES);
    expect(recovery.formatted).toMatch(/^GW-([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/);

    const parsedExact = parseRecoveryKey(recovery.formatted);
    assertBytesEqual(parsedExact, recovery.raw);

    const lowercaseNoDashes = recovery.formatted
      .toLowerCase()
      .replace(/^gw-/, "")
      .replace(/-/g, " ");
    assertBytesEqual(parseRecoveryKey(lowercaseNoDashes), recovery.raw);

    expect(() => formatRecoveryKey(new Uint8Array(31))).toThrowError(
      GatewardCryptoError,
    );
    expect(() => parseRecoveryKey("GW-INVALID")).toThrowError(
      GatewardCryptoError,
    );
    expect(() =>
      parseRecoveryKey(recovery.formatted.replace(/[A-Z2-7]/, "1")),
    ).toThrowError(GatewardCryptoError);
  });
});

describe("PBKDF2 Split-Key Wrapping & Account Recovery", () => {
  it("wraps and unwraps X25519 private key via 600k PBKDF2 split keys", async () => {
    const keypair = await generateIdentityKeyPair();
    const salt = generateKdfSalt();
    expect(salt.byteLength).toBe(ACCOUNT_KDF_SALT_BYTES);

    const password = "correct-horse-battery-staple-gateward!";
    const derived = await deriveSplitPasswordKeys(
      password,
      salt,
      ACCOUNT_KDF_ITERATIONS,
    );
    expect(derived.authVerifier.byteLength).toBe(AUTH_VERIFIER_BYTES);

    const wrapped = await wrapPrivateKeyWithKek(
      keypair.privateKeyPkcs8,
      derived.kek,
    );

    const reDerived = await deriveSplitPasswordKeys(
      password,
      salt,
      ACCOUNT_KDF_ITERATIONS,
    );
    assertBytesEqual(reDerived.authVerifier, derived.authVerifier);

    const unwrapped = await unwrapPrivateKeyWithKek(wrapped, reDerived.kek);
    assertBytesEqual(unwrapped, keypair.privateKeyPkcs8);

    // Wrong password must produce a different verifier and fail AES-GCM unwrap
    const wrong = await deriveSplitPasswordKeys(
      "wrong-password-12345",
      salt,
      ACCOUNT_KDF_ITERATIONS,
    );
    expect(wrong.authVerifier).not.toEqual(derived.authVerifier);
    await expect(unwrapPrivateKeyWithKek(wrapped, wrong.kek)).rejects.toThrow();
  });

  it("recovers, proves possession via X25519 ECDH, and re-wraps under a new password", async () => {
    const keypair = await generateIdentityKeyPair();
    const recovery = generateRecoveryKey();

    const oldSalt = generateKdfSalt();
    const oldDerived = await deriveSplitPasswordKeys("old-password-1234", oldSalt);
    const oldWrapped = await wrapPrivateKeyWithKek(
      keypair.privateKeyPkcs8,
      oldDerived.kek,
    );
    const recoveryWrapped = await wrapPrivateKeyWithRecoveryKey(
      keypair.privateKeyPkcs8,
      recovery.formatted,
    );

    // Wrong recovery key must fail
    const wrongRecovery = generateRecoveryKey();
    await expect(
      unwrapPrivateKeyWithRecoveryKey(recoveryWrapped, wrongRecovery.formatted),
    ).rejects.toThrow();

    // Cross-context AAD isolation: KEK-wrapped key cannot be unwrapped via recovery path
    await expect(
      unwrapPrivateKeyWithRecoveryKey(oldWrapped, recovery.formatted),
    ).rejects.toThrow();

    // Re-wrap with new password
    const newPassword = "new-strong-password-5678";
    const rewrapped = await rewrapPrivateKeyWithNewPassword(
      recoveryWrapped,
      recovery.formatted,
      newPassword,
    );
    assertBytesEqual(rewrapped.privateKeyPkcs8, keypair.privateKeyPkcs8);

    // New password unwraps to the exact same private key
    const loginKeys = await deriveSplitPasswordKeys(
      newPassword,
      rewrapped.kdfSalt,
    );
    assertBytesEqual(loginKeys.authVerifier, rewrapped.authVerifier);
    const unwrappedAfterRecovery = await unwrapPrivateKeyWithKek(
      rewrapped.encryptedPrivateKey,
      loginKeys.kek,
    );
    assertBytesEqual(unwrappedAfterRecovery, keypair.privateKeyPkcs8);

    // Old password KEK cannot unwrap the newly re-wrapped blob
    await expect(
      unwrapPrivateKeyWithKek(rewrapped.encryptedPrivateKey, oldDerived.kek),
    ).rejects.toThrow();

    // Zero-knowledge recovery proof matches server-side X25519(srvPriv, userPub) + HMAC
    const serverEphemeral = await generateIdentityKeyPair();
    const challengeId = "550e8400-e29b-41d4-a716-446655440000";
    const clientProof = await computeRecoveryProof(
      rewrapped.privateKeyPkcs8,
      serverEphemeral.publicKey,
      challengeId,
    );

    const serverProof = await computeRecoveryProof(
      serverEphemeral.privateKeyPkcs8,
      keypair.publicKey,
      challengeId,
    );
    assertBytesEqual(clientProof, serverProof);
  });
});
