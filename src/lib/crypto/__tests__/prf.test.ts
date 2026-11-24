import { describe, expect, it } from "vitest";
import {
  decryptTransferLabel,
  deriveSplitPasswordRawKek,
  encryptTransferLabel,
  generateIdentityKeyPair,
  generateKdfSalt,
  generatePrfSalt,
  PRF_SALT_BYTES,
  unwrapVaultBundleWithPrf,
  wrapVaultBundleWithPrf,
} from "@/lib/crypto";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const CREDENTIAL_ID = "cred-workstation-yubikey-01";
const TRANSFER_UUID = "550e8400-e29b-41d4-a716-446655440000";

describe("Passkey PRF Vault Key Wrapping & KEK Label Continuity", () => {
  it("wraps (rawKek + privateKeyPkcs8) and unwraps a working KEK that decrypts existing labels", async () => {
    const kdfSalt = generateKdfSalt();
    const { rawKek, kek } = await deriveSplitPasswordRawKek(
      "CorrectHorse!2026#",
      kdfSalt,
      100_000,
    );
    const identity = await generateIdentityKeyPair();
    const prfSalt = generatePrfSalt();
    expect(prfSalt.byteLength).toBe(PRF_SALT_BYTES);

    const prfOutput = globalThis.crypto.getRandomValues(new Uint8Array(32));

    // Encrypt a private label under the original password-derived KEK
    const encryptedLabel = await encryptTransferLabel(
      { version: 1, label: "Q4 Partnership K-1", tags: ["tax", "confidential"] },
      kek,
      TRANSFER_UUID,
      USER_ID,
    );

    const wrapped = await wrapVaultBundleWithPrf({
      rawKek,
      privateKeyPkcs8: identity.privateKeyPkcs8,
      prfOutput,
      prfSalt,
      userId: USER_ID,
      credentialId: CREDENTIAL_ID,
    });

    // Zero rawKek just like the UI does immediately after enrollment
    rawKek.fill(0);

    const recovered = await unwrapVaultBundleWithPrf({
      wrappedVaultKey: wrapped,
      prfOutput,
      prfSalt,
      userId: USER_ID,
      credentialId: CREDENTIAL_ID,
    });

    expect(Array.from(recovered.privateKeyPkcs8)).toEqual(
      Array.from(identity.privateKeyPkcs8),
    );

    const decryptedLabel = await decryptTransferLabel(
      encryptedLabel,
      recovered.kek,
      TRANSFER_UUID,
      USER_ID,
    );
    expect(decryptedLabel.label).toBe("Q4 Partnership K-1");
    expect(decryptedLabel.tags).toEqual(["tax", "confidential"]);
  });

  it("rejects wrong PRF output, wrong salt, swapped userId/credentialId AAD, and bit tampering", async () => {
    const kdfSalt = generateKdfSalt();
    const { rawKek } = await deriveSplitPasswordRawKek(
      "Passphrase!2026#",
      kdfSalt,
      100_000,
    );
    const identity = await generateIdentityKeyPair();
    const prfSalt = generatePrfSalt();
    const prfOutput = globalThis.crypto.getRandomValues(new Uint8Array(32));

    const wrapped = await wrapVaultBundleWithPrf({
      rawKek,
      privateKeyPkcs8: identity.privateKeyPkcs8,
      prfOutput,
      prfSalt,
      userId: USER_ID,
      credentialId: CREDENTIAL_ID,
    });
    rawKek.fill(0);

    const wrongPrf = new Uint8Array(prfOutput);
    wrongPrf[0] = (wrongPrf[0] ?? 0) ^ 0xff;
    await expect(
      unwrapVaultBundleWithPrf({
        wrappedVaultKey: wrapped,
        prfOutput: wrongPrf,
        prfSalt,
        userId: USER_ID,
        credentialId: CREDENTIAL_ID,
      }),
    ).rejects.toThrow();

    await expect(
      unwrapVaultBundleWithPrf({
        wrappedVaultKey: wrapped,
        prfOutput,
        prfSalt: generatePrfSalt(),
        userId: USER_ID,
        credentialId: CREDENTIAL_ID,
      }),
    ).rejects.toThrow();

    await expect(
      unwrapVaultBundleWithPrf({
        wrappedVaultKey: wrapped,
        prfOutput,
        prfSalt,
        userId: OTHER_USER_ID,
        credentialId: CREDENTIAL_ID,
      }),
    ).rejects.toThrow();

    await expect(
      unwrapVaultBundleWithPrf({
        wrappedVaultKey: wrapped,
        prfOutput,
        prfSalt,
        userId: USER_ID,
        credentialId: "other-cred",
      }),
    ).rejects.toThrow();

    const tampered = new Uint8Array(wrapped);
    tampered[20] = (tampered[20] ?? 0) ^ 0x01;
    await expect(
      unwrapVaultBundleWithPrf({
        wrappedVaultKey: tampered,
        prfOutput,
        prfSalt,
        userId: USER_ID,
        credentialId: CREDENTIAL_ID,
      }),
    ).rejects.toThrow();
  });
});
