import { describe, expect, it } from "vitest";
import { parseUserAgentFamily } from "@/lib/auth/session";
import {
  decodeBase64Url,
  decryptTransferLabel,
  deriveSplitPasswordKeys,
  encodeBase64Url,
  encryptTransferLabel,
  generateIdentityKeyPair,
  generateKdfSalt,
  preparePasswordChangeRotation,
  preparePasswordRotationFromUnlockedVault,
  unwrapPrivateKeyWithKek,
  wrapPrivateKeyWithKek,
} from "@/lib/crypto";

describe("Session User-Agent Family & Zero-Knowledge Password Rotation", () => {
  it("coarsens user-agent strings to Browser / OS families without retaining raw headers", () => {
    expect(
      parseUserAgentFamily(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      ),
    ).toBe("Chrome / Windows");
    expect(
      parseUserAgentFamily(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
      ),
    ).toBe("Safari / macOS");
    expect(parseUserAgentFamily(null)).toBe("Unknown client");
  });

  it("rotates password PBKDF2 salt & KEK while preserving X25519 identity key and encrypted labels", async () => {
    const userId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const transferId = "11111111-2222-4333-8444-555555555555";
    const oldPass = "OldPassword!2026#";
    const newPass = "NewPassword!2026#";

    const identity = await generateIdentityKeyPair();
    const oldSalt = generateKdfSalt();
    const oldKeys = await deriveSplitPasswordKeys(oldPass, oldSalt, 100_000);
    const oldWrappedPriv = await wrapPrivateKeyWithKek(
      identity.privateKeyPkcs8,
      oldKeys.kek,
    );
    const oldLabelEnc = await encryptTransferLabel(
      { version: 1, label: "Confidential Board Deck", tags: ["board"] },
      oldKeys.kek,
      transferId,
      userId,
    );

    const rotated = await preparePasswordChangeRotation({
      userId,
      currentPassword: oldPass,
      newPassword: newPass,
      currentKdfSaltB64: encodeBase64Url(oldSalt),
      currentEncryptedPrivateKeyB64: encodeBase64Url(oldWrappedPriv),
      labeledTransfers: [
        {
          id: transferId,
          encrypted_sender_label: encodeBase64Url(oldLabelEnc),
        },
      ],
      iterations: 100_000,
    });

    const newKeys = await deriveSplitPasswordKeys(
      newPass,
      decodeBase64Url(rotated.newKdfSaltB64u),
      100_000,
    );
    const recoveredPriv = await unwrapPrivateKeyWithKek(
      decodeBase64Url(rotated.newEncryptedPrivateKeyB64u),
      newKeys.kek,
    );
    expect(encodeBase64Url(recoveredPriv)).toBe(
      encodeBase64Url(identity.privateKeyPkcs8),
    );

    const recoveredLabel = await decryptTransferLabel(
      decodeBase64Url(rotated.rewrappedLabels[0]!.encrypted_sender_label),
      newKeys.kek,
      transferId,
      userId,
    );
    expect(recoveredLabel.label).toBe("Confidential Board Deck");
    expect(recoveredLabel.tags).toEqual(["board"]);
  });

  it("rotates password from an already-unlocked vault KEK without requiring old password", async () => {
    const userId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const transferId = "22222222-3333-4444-8555-666666666666";
    const oldPass = "OldPrfPass!2026#";
    const newPass = "NewPrfPass!2026#";

    const identity = await generateIdentityKeyPair();
    const oldSalt = generateKdfSalt();
    const oldKeys = await deriveSplitPasswordKeys(oldPass, oldSalt, 100_000);
    const oldWrappedPriv = await wrapPrivateKeyWithKek(
      identity.privateKeyPkcs8,
      oldKeys.kek,
    );
    const oldLabelEnc = await encryptTransferLabel(
      { version: 1, label: "PRF-Preserved Transfer", tags: ["passkey"] },
      oldKeys.kek,
      transferId,
      userId,
    );

    const rotated = await preparePasswordRotationFromUnlockedVault({
      userId,
      currentKek: oldKeys.kek,
      activePrivateKeyPkcs8: identity.privateKeyPkcs8,
      newPassword: newPass,
      labeledTransfers: [
        {
          id: transferId,
          encrypted_sender_label: encodeBase64Url(oldLabelEnc),
        },
      ],
      userKeys: [
        {
          version: 1,
          status: "active",
          encrypted_private_key: encodeBase64Url(oldWrappedPriv),
        },
      ],
      iterations: 100_000,
    });

    const newKeys = await deriveSplitPasswordKeys(
      newPass,
      decodeBase64Url(rotated.newKdfSaltB64u),
      100_000,
    );
    const recoveredPriv = await unwrapPrivateKeyWithKek(
      decodeBase64Url(rotated.newEncryptedPrivateKeyB64u),
      newKeys.kek,
    );
    expect(encodeBase64Url(recoveredPriv)).toBe(
      encodeBase64Url(identity.privateKeyPkcs8),
    );

    const recoveredLabel = await decryptTransferLabel(
      decodeBase64Url(rotated.rewrappedLabels[0]!.encrypted_sender_label),
      newKeys.kek,
      transferId,
      userId,
    );
    expect(recoveredLabel.label).toBe("PRF-Preserved Transfer");
  });
});
