import { describe, expect, it } from "vitest";
import {
  CHUNK_SIZE_BYTES,
  collectDecryptedBytes,
  combineShares,
  decryptChunks,
  decryptMetadata,
  deriveSplitPasswordKeys,
  deriveTransferKeys,
  encodeBase64Url,
  encryptChunks,
  encryptMetadata,
  generateIdentityKeyPair,
  generateKdfSalt,
  generateMasterTransferKey,
  MTK_BYTES,
  preparePasswordChangeRotation,
  rewrapQuorumShareForCeremony,
  type TransferMetadata,
  unwrapCeremonyQuorumShare,
  unwrapMtkForMember,
  unwrapMtkForRecipient,
  unwrapPrivateKeyWithKek,
  unwrapQuorumShareForMember,
  WRAPPED_MTK_BYTES,
  WRAPPED_QUORUM_SHARE_BYTES,
  wrapMtkForRecipient,
  wrapMtkForRecipients,
  wrapPrivateKeyWithKek,
  wrapQuorumSharesForRecipients,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";

const TRANSFER_UUID = "550e8400-e29b-41d4-a716-446655440000";
const OTHER_TRANSFER_UUID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

function flipBit(bytes: Uint8Array, offset: number): Uint8Array {
  const copy = new Uint8Array(bytes);
  copy[offset] = (copy[offset] ?? 0) ^ 0x01;
  return copy;
}

function assertBytesEqual(actual: Uint8Array, expected: Uint8Array): void {
  expect(actual.byteLength).toBe(expected.byteLength);
  for (let i = 0; i < expected.byteLength; i++) {
    if (actual[i] !== expected[i]) {
      throw new Error(`Byte mismatch at index ${i}`);
    }
  }
}

describe("Asymmetric X25519 MTK Wrapping (Inbound Dropboxes)", () => {
  it("wraps and unwraps MTK for recipient and decrypts full inbound payload", async () => {
    const recipient = await generateIdentityKeyPair();
    const mtk = generateMasterTransferKey();

    const wrapped = await wrapMtkForRecipient(
      mtk,
      recipient.publicKey,
      TRANSFER_UUID,
    );
    expect(wrapped.ephemeralPublicKey.byteLength).toBe(
      X25519_PUBLIC_KEY_BYTES,
    );
    expect(wrapped.wrappedMtk.byteLength).toBe(WRAPPED_MTK_BYTES);

    // Sender encrypts metadata & payload with MTK
    const senderKeys = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const payload = new TextEncoder().encode("Q4-client-tax-document-contents");
    const metadata: TransferMetadata = {
      version: 1,
      kind: "file",
      filename: "w2-2026.pdf",
      mimeType: "application/pdf",
      originalSizeBytes: payload.byteLength,
      chunkCount: 1,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
    };
    const encMeta = await encryptMetadata(
      metadata,
      senderKeys.metadataKey,
      TRANSFER_UUID,
    );
    const encryptedChunks: Uint8Array[] = [];
    for await (const chunk of encryptChunks(payload, {
      payloadKey: senderKeys.payloadKey,
      transferUuid: TRANSFER_UUID,
    })) {
      encryptedChunks.push(chunk.ciphertext);
    }

    // Recipient unwraps MTK using their private key and decrypts everything
    const unwrappedMtk = await unwrapMtkForRecipient(
      wrapped.wrappedMtk,
      wrapped.ephemeralPublicKey,
      recipient.privateKeyPkcs8,
      TRANSFER_UUID,
    );
    expect(unwrappedMtk.byteLength).toBe(MTK_BYTES);
    assertBytesEqual(unwrappedMtk, mtk);

    const recipientKeys = await deriveTransferKeys(unwrappedMtk, TRANSFER_UUID);
    const decMeta = await decryptMetadata(
      encMeta,
      recipientKeys.metadataKey,
      TRANSFER_UUID,
    );
    expect(decMeta).toEqual(metadata);

    const decPayload = await collectDecryptedBytes(
      decryptChunks(encryptedChunks, {
        payloadKey: recipientKeys.payloadKey,
        transferUuid: TRANSFER_UUID,
        expectedChunkCount: decMeta.chunkCount,
      }),
    );
    assertBytesEqual(decPayload, payload);
  });

  it("rejects wrong recipient private key and wrong transferUuid AAD/salt", async () => {
    const recipient = await generateIdentityKeyPair();
    const attacker = await generateIdentityKeyPair();
    const mtk = generateMasterTransferKey();

    const wrapped = await wrapMtkForRecipient(
      mtk,
      recipient.publicKey,
      TRANSFER_UUID,
    );

    await expect(
      unwrapMtkForRecipient(
        wrapped.wrappedMtk,
        wrapped.ephemeralPublicKey,
        attacker.privateKeyPkcs8,
        TRANSFER_UUID,
      ),
    ).rejects.toThrow();

    await expect(
      unwrapMtkForRecipient(
        wrapped.wrappedMtk,
        wrapped.ephemeralPublicKey,
        recipient.privateKeyPkcs8,
        OTHER_TRANSFER_UUID,
      ),
    ).rejects.toThrow();
  });

  it("rejects 1-bit tampering in wrappedMtk (IV, ciphertext, tag) or ephemeralPublicKey", async () => {
    const recipient = await generateIdentityKeyPair();
    const mtk = generateMasterTransferKey();

    const wrapped = await wrapMtkForRecipient(
      mtk,
      recipient.publicKey,
      TRANSFER_UUID,
    );

    for (const offset of [0, 16, wrapped.wrappedMtk.byteLength - 1]) {
      await expect(
        unwrapMtkForRecipient(
          flipBit(wrapped.wrappedMtk, offset),
          wrapped.ephemeralPublicKey,
          recipient.privateKeyPkcs8,
          TRANSFER_UUID,
        ),
      ).rejects.toThrow();
    }

    await expect(
      unwrapMtkForRecipient(
        wrapped.wrappedMtk,
        flipBit(wrapped.ephemeralPublicKey, 5),
        recipient.privateKeyPkcs8,
        TRANSFER_UUID,
      ),
    ).rejects.toThrow();
  });

  it("wraps MTK to multiple team members independently with swapped-UID and domain isolation", async () => {
    const alice = await generateIdentityKeyPair();
    const bob = await generateIdentityKeyPair();
    const outsider = await generateIdentityKeyPair();
    const aliceId = "11111111-1111-4111-8111-111111111111";
    const bobId = "22222222-2222-4222-8222-222222222222";
    const mtk = generateMasterTransferKey();

    const envelopes = await wrapMtkForRecipients(
      mtk,
      [
        { userId: aliceId, publicKey: alice.publicKey },
        { userId: bobId, publicKey: bob.publicKey },
      ],
      TRANSFER_UUID,
    );
    expect(envelopes).toHaveLength(2);

    const aliceEnv = envelopes.find((e) => e.userId === aliceId)!;
    const bobEnv = envelopes.find((e) => e.userId === bobId)!;

    const aliceUnwrapped = await unwrapMtkForMember(
      aliceEnv.wrappedMtk,
      aliceEnv.ephemeralPublicKey,
      alice.privateKeyPkcs8,
      TRANSFER_UUID,
      aliceId,
    );
    const bobUnwrapped = await unwrapMtkForMember(
      bobEnv.wrappedMtk,
      bobEnv.ephemeralPublicKey,
      bob.privateKeyPkcs8,
      TRANSFER_UUID,
      bobId,
    );
    assertBytesEqual(aliceUnwrapped, mtk);
    assertBytesEqual(bobUnwrapped, mtk);

    // Swapping recipientUserId AAD fails
    await expect(
      unwrapMtkForMember(
        aliceEnv.wrappedMtk,
        aliceEnv.ephemeralPublicKey,
        alice.privateKeyPkcs8,
        TRANSFER_UUID,
        bobId,
      ),
    ).rejects.toThrow();

    // Non-member key fails
    await expect(
      unwrapMtkForMember(
        aliceEnv.wrappedMtk,
        aliceEnv.ephemeralPublicKey,
        outsider.privateKeyPkcs8,
        TRANSFER_UUID,
        aliceId,
      ),
    ).rejects.toThrow();

    // Domain separation rejects cross-mode unwrapping
    await expect(
      unwrapMtkForRecipient(
        aliceEnv.wrappedMtk,
        aliceEnv.ephemeralPublicKey,
        alice.privateKeyPkcs8,
        TRANSFER_UUID,
      ),
    ).rejects.toThrow();

    // Empty or duplicate recipients fail
    await expect(wrapMtkForRecipients(mtk, [], TRANSFER_UUID)).rejects.toThrow();
    await expect(
      wrapMtkForRecipients(
        mtk,
        [
          { userId: aliceId, publicKey: alice.publicKey },
          { userId: aliceId, publicKey: bob.publicKey },
        ],
        TRANSFER_UUID,
      ),
    ).rejects.toThrow();
  });

  it("wraps M-of-N Shamir quorum shares, executes ceremony re-wrap, and rejects AAD tampering", async () => {
    const alice = await generateIdentityKeyPair();
    const bob = await generateIdentityKeyPair();
    const carol = await generateIdentityKeyPair();
    const ceremonyKp = await generateIdentityKeyPair();
    const mtk = generateMasterTransferKey();

    const aliceId = "11111111-1111-4111-8111-111111111111";
    const bobId = "22222222-2222-4222-8222-222222222222";
    const carolId = "33333333-3333-4333-8333-333333333333";
    const ceremonyId = "cccccccc-1111-4111-8111-111111111111";

    const envelopes = await wrapQuorumSharesForRecipients(
      mtk,
      [
        { userId: aliceId, publicKey: alice.publicKey, keyVersion: 1 },
        { userId: bobId, publicKey: bob.publicKey, keyVersion: 2 },
        { userId: carolId, publicKey: carol.publicKey, keyVersion: 1 },
      ],
      2,
      TRANSFER_UUID,
    );
    expect(envelopes).toHaveLength(3);
    for (const env of envelopes) {
      expect(env.wrappedShare.byteLength).toBe(WRAPPED_QUORUM_SHARE_BYTES);
    }

    const aliceEnv = envelopes.find((e) => e.userId === aliceId)!;
    const carolEnv = envelopes.find((e) => e.userId === carolId)!;

    const aliceShare = await unwrapQuorumShareForMember(
      aliceEnv.wrappedShare,
      aliceEnv.ephemeralPublicKey,
      alice.privateKeyPkcs8,
      TRANSFER_UUID,
      aliceId,
      aliceEnv.shareIndex,
    );
    const carolShare = await unwrapQuorumShareForMember(
      carolEnv.wrappedShare,
      carolEnv.ephemeralPublicKey,
      carol.privateKeyPkcs8,
      TRANSFER_UUID,
      carolId,
      carolEnv.shareIndex,
    );

    // Wrong expectedShareIndex or wrong userId AAD fails
    await expect(
      unwrapQuorumShareForMember(
        carolEnv.wrappedShare,
        carolEnv.ephemeralPublicKey,
        carol.privateKeyPkcs8,
        TRANSFER_UUID,
        carolId,
        aliceEnv.shareIndex,
      ),
    ).rejects.toThrow();

    // Carol re-wraps her share to Alice's ceremony key
    const rewrapped = await rewrapQuorumShareForCeremony(
      carolShare,
      ceremonyKp.publicKey,
      TRANSFER_UUID,
      ceremonyId,
      carolId,
    );
    expect(rewrapped.rewrappedShare.byteLength).toBe(WRAPPED_QUORUM_SHARE_BYTES);

    // Wrong ceremonyId or approverUserId fails unwrap
    await expect(
      unwrapCeremonyQuorumShare(
        rewrapped.rewrappedShare,
        rewrapped.ephemeralPublicKey,
        ceremonyKp.privateKeyPkcs8,
        TRANSFER_UUID,
        "dddddddd-1111-4111-8111-111111111111",
        carolId,
      ),
    ).rejects.toThrow();
    await expect(
      unwrapCeremonyQuorumShare(
        rewrapped.rewrappedShare,
        rewrapped.ephemeralPublicKey,
        ceremonyKp.privateKeyPkcs8,
        TRANSFER_UUID,
        ceremonyId,
        bobId,
      ),
    ).rejects.toThrow();

    const aliceCarolShare = await unwrapCeremonyQuorumShare(
      rewrapped.rewrappedShare,
      rewrapped.ephemeralPublicKey,
      ceremonyKp.privateKeyPkcs8,
      TRANSFER_UUID,
      ceremonyId,
      carolId,
    );
    const recoveredMtk = combineShares([aliceShare, aliceCarolShare]);
    assertBytesEqual(recoveredMtk, mtk);
  });

  it("atomically re-wraps multiple identity key versions (decrypt_only + active) on password change", async () => {
    const oldSalt = generateKdfSalt();
    const { kek: oldKek } = await deriveSplitPasswordKeys(
      "old-correct-password-1234",
      oldSalt,
      100_000,
    );
    const v1 = await generateIdentityKeyPair();
    const v2 = await generateIdentityKeyPair();

    const wrappedV1 = await wrapPrivateKeyWithKek(v1.privateKeyPkcs8, oldKek);
    const wrappedV2 = await wrapPrivateKeyWithKek(v2.privateKeyPkcs8, oldKek);

    const rotated = await preparePasswordChangeRotation({
      userId: "11111111-1111-4111-8111-111111111111",
      currentPassword: "old-correct-password-1234",
      newPassword: "new-rotated-password-5678",
      currentKdfSaltB64: encodeBase64Url(oldSalt),
      currentEncryptedPrivateKeyB64: encodeBase64Url(wrappedV2),
      labeledTransfers: [],
      userKeys: [
        {
          version: 2,
          status: "active",
          encrypted_private_key: encodeBase64Url(wrappedV2),
        },
        {
          version: 1,
          status: "decrypt_only",
          encrypted_private_key: encodeBase64Url(wrappedV1),
        },
      ],
      iterations: 100_000,
    });

    expect(rotated.rewrappedUserKeys).toHaveLength(2);
    const rewrappedV1 = rotated.rewrappedUserKeys.find((k) => k.version === 1)!;
    const rewrappedV2 = rotated.rewrappedUserKeys.find((k) => k.version === 2)!;

    const unwrappedV1 = await unwrapPrivateKeyWithKek(
      Uint8Array.from(
        Buffer.from(rewrappedV1.encrypted_private_key, "base64url"),
      ),
      rotated.newKek,
    );
    const unwrappedV2 = await unwrapPrivateKeyWithKek(
      Uint8Array.from(
        Buffer.from(rewrappedV2.encrypted_private_key, "base64url"),
      ),
      rotated.newKek,
    );
    assertBytesEqual(unwrappedV1, v1.privateKeyPkcs8);
    assertBytesEqual(unwrappedV2, v2.privateKeyPkcs8);
  });
});
