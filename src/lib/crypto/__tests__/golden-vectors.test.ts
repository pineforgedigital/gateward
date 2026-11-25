import { describe, expect, it } from "vitest";
import { verifyAuditChain } from "@/lib/audit/chain";
import { verifyGovernanceAuditChain } from "@/lib/audit/governance";
import {
  combineShares,
  computePublicKeyFingerprint,
  decodeBase64Url,
  decryptChunk,
  decryptMetadata,
  decryptRecipientAck,
  decryptRoomItemMetadata,
  decryptRoomMetadata,
  decryptRoomNote,
  decryptTransferLabel,
  deriveRoomAccessVerifier,
  deriveRoomItemKeys,
  deriveSplitPinKeys,
  deriveTransferKeys,
  encodeBase64Url,
  encryptRecipientAck,
  packQuorumShare,
  rewrapQuorumShareForCeremony,
  splitSecret,
  unwrapCeremonyQuorumShare,
  unwrapMtkForMember,
  unwrapMtkForRecipient,
  unwrapQuorumShareForMember,
  unwrapRoomKeyForMember,
  unwrapVaultBundleWithPrf,
  wrapQuorumShareForMember,
} from "@/lib/crypto";
import { verifySignedReceipt } from "@/lib/receipts/verify";
import {
  signWebhookPayload,
  verifyWebhookSignature,
} from "@/lib/webhooks/signing";
import vectors from "./fixtures/golden-vectors-v1.json";

describe("Gateward frozen wire-protocol golden vectors (v1/v2)", () => {
  it("verifies PIN PBKDF2 split keys, single-factor & 3-factor decryption, and chunk framing", async () => {
    const mtk = decodeBase64Url(vectors.mtkB64u);
    const keyB = decodeBase64Url(vectors.keyBB64u);
    const pinSalt = decodeBase64Url(vectors.pinSaltB64u);

    const pinKeys = await deriveSplitPinKeys(vectors.pin, pinSalt);
    expect(encodeBase64Url(pinKeys.pinAuthVerifier)).toBe(
      vectors.pinAuthVerifierB64u,
    );
    expect(encodeBase64Url(pinKeys.pinKey)).toBe(vectors.pinKeyB64u);

    const single = await deriveTransferKeys(mtk, vectors.transferUuid);
    const threeFactor = await deriveTransferKeys(
      mtk,
      vectors.transferUuid,
      pinKeys.pinKey,
      keyB,
    );

    const metaV1 = await decryptMetadata(
      decodeBase64Url(vectors.metadataV1.encryptedB64u),
      single.metadataKey,
      vectors.transferUuid,
    );
    expect(metaV1).toEqual(vectors.metadataV1.plaintext);

    const metaV2 = await decryptMetadata(
      decodeBase64Url(vectors.metadataV2Bundle.encryptedB64u),
      threeFactor.metadataKey,
      vectors.transferUuid,
    );
    expect(metaV2).toEqual(vectors.metadataV2Bundle.plaintext);

    const emptyDecrypted = await decryptChunk({
      ciphertext: decodeBase64Url(
        vectors.chunksSingleFactor.emptyChunkEncryptedB64u,
      ),
      payloadKey: single.payloadKey,
      transferUuid: vectors.transferUuid,
      chunkIndex: 0,
      isLastChunk: true,
    });
    expect(emptyDecrypted.byteLength).toBe(0);

    const secretDecrypted = await decryptChunk({
      ciphertext: decodeBase64Url(
        vectors.chunksSingleFactor.secretChunkEncryptedB64u,
      ),
      payloadKey: single.payloadKey,
      transferUuid: vectors.transferUuid,
      chunkIndex: 0,
      isLastChunk: true,
    });
    expect(new TextDecoder().decode(secretDecrypted)).toBe(
      vectors.chunksSingleFactor.secretPlaintext,
    );

    // Wrong chunk index AAD must fail authentication
    await expect(
      decryptChunk({
        ciphertext: decodeBase64Url(
          vectors.chunksSingleFactor.secretChunkEncryptedB64u,
        ),
        payloadKey: single.payloadKey,
        transferUuid: vectors.transferUuid,
        chunkIndex: 1,
        isLastChunk: true,
      }),
    ).rejects.toThrow();
  });

  it("verifies X25519 personal & member MTK unwrapping, private labels, and Passkey PRF vault blobs", async () => {
    const privPkcs8 = decodeBase64Url(
      vectors.asymmetricX25519.recipientPrivateKeyPkcs8B64u,
    );
    const ephPub = decodeBase64Url(vectors.asymmetricX25519.ephemeralPublicKeyB64u);

    const personalMtk = await unwrapMtkForRecipient(
      decodeBase64Url(vectors.asymmetricX25519.personalWrappedMtkB64u),
      ephPub,
      privPkcs8,
      vectors.transferUuid,
    );
    expect(encodeBase64Url(personalMtk)).toBe(vectors.mtkB64u);

    const memberMtk = await unwrapMtkForMember(
      decodeBase64Url(vectors.asymmetricX25519.memberWrappedMtkB64u),
      ephPub,
      privPkcs8,
      vectors.transferUuid,
      vectors.asymmetricX25519.memberUserId,
    );
    expect(encodeBase64Url(memberMtk)).toBe(vectors.mtkB64u);

    await expect(
      unwrapMtkForMember(
        decodeBase64Url(vectors.asymmetricX25519.memberWrappedMtkB64u),
        ephPub,
        privPkcs8,
        vectors.transferUuid,
        "cccccccc-dddd-4eee-8fff-000000000000",
      ),
    ).rejects.toThrow();

    const kekKey = await globalThis.crypto.subtle.importKey(
      "raw",
      decodeBase64Url(vectors.transferLabel.rawKekB64u),
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const decryptedLabel = await decryptTransferLabel(
      decodeBase64Url(vectors.transferLabel.encryptedB64u),
      kekKey,
      vectors.transferUuid,
      vectors.transferLabel.ownerUserId,
    );
    expect(decryptedLabel).toEqual(vectors.transferLabel.plaintext);

    const prfUnwrapped = await unwrapVaultBundleWithPrf({
      wrappedVaultKey: decodeBase64Url(
        vectors.passkeyPrfVault.wrappedVaultKeyB64u,
      ),
      prfOutput: decodeBase64Url(vectors.passkeyPrfVault.prfOutputB64u),
      prfSalt: decodeBase64Url(vectors.passkeyPrfVault.prfSaltB64u),
      userId: vectors.passkeyPrfVault.userId,
      credentialId: vectors.passkeyPrfVault.credentialId,
    });
    expect(encodeBase64Url(prfUnwrapped.privateKeyPkcs8)).toBe(
      vectors.asymmetricX25519.recipientPrivateKeyPkcs8B64u,
    );
    const reDecryptedLabel = await decryptTransferLabel(
      decodeBase64Url(vectors.transferLabel.encryptedB64u),
      prfUnwrapped.kek,
      vectors.transferUuid,
      vectors.transferLabel.ownerUserId,
    );
    expect(reDecryptedLabel).toEqual(vectors.transferLabel.plaintext);

    const fp = await computePublicKeyFingerprint(
      decodeBase64Url(vectors.asymmetricX25519.recipientPublicKeyB64u),
    );
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
  });

  it("verifies frozen SHA-256 audit hash chain and HMAC-SHA-256 webhook signature", async () => {
    const chainResult = await verifyAuditChain(
      vectors.auditChain.entries,
      vectors.auditChain.chainUserId,
    );
    expect(chainResult.valid).toBe(true);
    expect(chainResult.ownChainChecked).toBe(2);
    expect(chainResult.headHash).toBe(vectors.auditChain.entries[1]?.eventHash);

    const signed = await signWebhookPayload(
      vectors.webhookSignature.secret,
      vectors.webhookSignature.rawBody,
      vectors.webhookSignature.timestamp,
    );
    expect(signed.signature).toBe(vectors.webhookSignature.signatureHex);
    expect(signed.header).toBe(vectors.webhookSignature.header);

    const verified = await verifyWebhookSignature(
      vectors.webhookSignature.secret,
      vectors.webhookSignature.rawBody,
      vectors.webhookSignature.header,
      { nowSec: vectors.webhookSignature.timestamp + 15 },
    );
    expect(verified.valid).toBe(true);

    const tampered = await verifyWebhookSignature(
      vectors.webhookSignature.secret,
      `${vectors.webhookSignature.rawBody} `,
      vectors.webhookSignature.header,
      { nowSec: vectors.webhookSignature.timestamp + 15 },
    );
    expect(tampered.valid).toBe(false);
  });

  it("verifies frozen gateward-gov-audit-v1 chain and Ed25519 shredding receipt vectors", async () => {
    const govEntries = vectors.governanceAuditChain.entries.map((entry) => ({
      ...entry,
      scopeType: entry.scopeType as "org" | "user",
    }));
    const govRes = await verifyGovernanceAuditChain(
      govEntries,
      vectors.governanceAuditChain.scopeType as "org" | "user",
      vectors.governanceAuditChain.scopeId,
    );
    expect(govRes.valid).toBe(true);
    expect(govRes.totalChecked).toBe(2);
    expect(govRes.headHash).toBe(govEntries[1]?.eventHash);

    const receiptRes = await verifySignedReceipt(vectors.ed25519Receipt);
    expect(receiptRes.valid).toBe(true);
    expect(receiptRes.keyId).toBe(vectors.ed25519Receipt.key_id);
    expect(receiptRes.transferId).toBe(vectors.transferUuid);

    const tamperedReceipt = {
      ...vectors.ed25519Receipt,
      receipt: {
        ...vectors.ed25519Receipt.receipt,
        envelopes_purged: false,
      },
    };
    expect((await verifySignedReceipt(tamperedReceipt)).valid).toBe(false);
  });

  it("verifies frozen metadata intakeResponses and recipient X25519 acknowledgement vectors", async () => {
    const single = await deriveTransferKeys(
      decodeBase64Url(vectors.mtkB64u),
      vectors.transferUuid,
    );

    const decryptedIntakeMeta = await decryptMetadata(
      decodeBase64Url(vectors.metadataV1WithIntake.encryptedB64u),
      single.metadataKey,
      vectors.transferUuid,
    );
    expect(decryptedIntakeMeta).toEqual(vectors.metadataV1WithIntake.plaintext);

    const deterministicAck = await encryptRecipientAck(
      vectors.recipientAck.plaintextMessage,
      decodeBase64Url(vectors.asymmetricX25519.recipientPublicKeyB64u),
      vectors.transferUuid,
      {
        ephemeralPublicKey: decodeBase64Url(
          vectors.recipientAck.ephemeralPublicKeyB64u,
        ),
        ephemeralPrivateKeyPkcs8: decodeBase64Url(
          vectors.recipientAck.ephemeralPrivateKeyPkcs8B64u,
        ),
        iv: decodeBase64Url(vectors.recipientAck.ivB64u),
      },
    );
    expect(encodeBase64Url(deterministicAck.encryptedAck)).toBe(
      vectors.recipientAck.encryptedAckB64u,
    );

    const decryptedAckMsg = await decryptRecipientAck(
      decodeBase64Url(vectors.recipientAck.ephemeralPublicKeyB64u),
      decodeBase64Url(vectors.recipientAck.encryptedAckB64u),
      decodeBase64Url(vectors.asymmetricX25519.recipientPrivateKeyPkcs8B64u),
      vectors.transferUuid,
    );
    expect(decryptedAckMsg).toBe(vectors.recipientAck.plaintextMessage);

    await expect(
      decryptRecipientAck(
        decodeBase64Url(vectors.recipientAck.ephemeralPublicKeyB64u),
        decodeBase64Url(vectors.recipientAck.encryptedAckB64u),
        decodeBase64Url(vectors.asymmetricX25519.recipientPrivateKeyPkcs8B64u),
        "99999999-9999-4999-8999-999999999999",
      ),
    ).rejects.toThrow();
  });

  it("verifies frozen GF(256) Shamir split and quorum share wrap/rewrap vectors", async () => {
    const mtk = decodeBase64Url(vectors.mtkB64u);
    const coeffs = decodeBase64Url(
      vectors.shamirSplit2of3.deterministicCoeffsB64u,
    );
    const shares = splitSecret(
      mtk,
      vectors.shamirSplit2of3.threshold,
      vectors.shamirSplit2of3.totalShares,
      { randomBytes: () => coeffs },
    );
    expect(shares).toHaveLength(vectors.shamirSplit2of3.shares.length);

    for (let i = 0; i < shares.length; i++) {
      const frozen = vectors.shamirSplit2of3.shares[i]!;
      expect(shares[i]!.index).toBe(frozen.index);
      expect(encodeBase64Url(shares[i]!.data)).toBe(frozen.dataB64u);
      expect(encodeBase64Url(packQuorumShare(shares[i]!))).toBe(
        frozen.packedB64u,
      );
    }

    expect(combineShares([shares[0]!, shares[1]!])).toEqual(mtk);
    expect(combineShares([shares[0]!, shares[2]!])).toEqual(mtk);
    expect(combineShares([shares[1]!, shares[2]!])).toEqual(mtk);

    const wrapped = await wrapQuorumShareForMember(
      shares[0]!,
      decodeBase64Url(vectors.asymmetricX25519.recipientPublicKeyB64u),
      vectors.transferUuid,
      vectors.quorumShareWrap.memberUserId,
      {
        ephemeralPublicKey: decodeBase64Url(
          vectors.recipientAck.ephemeralPublicKeyB64u,
        ),
        ephemeralPrivateKeyPkcs8: decodeBase64Url(
          vectors.recipientAck.ephemeralPrivateKeyPkcs8B64u,
        ),
        iv: decodeBase64Url(vectors.quorumShareWrap.wrapIvB64u),
      },
    );
    expect(encodeBase64Url(wrapped.wrappedShare)).toBe(
      vectors.quorumShareWrap.wrappedShareB64u,
    );

    const unwrappedMember = await unwrapQuorumShareForMember(
      decodeBase64Url(vectors.quorumShareWrap.wrappedShareB64u),
      decodeBase64Url(vectors.recipientAck.ephemeralPublicKeyB64u),
      decodeBase64Url(vectors.asymmetricX25519.recipientPrivateKeyPkcs8B64u),
      vectors.transferUuid,
      vectors.quorumShareWrap.memberUserId,
      vectors.quorumShareWrap.shareIndex,
    );
    expect(unwrappedMember.index).toBe(shares[0]!.index);
    expect(unwrappedMember.data).toEqual(shares[0]!.data);

    const rewrapped = await rewrapQuorumShareForCeremony(
      unwrappedMember,
      decodeBase64Url(vectors.asymmetricX25519.recipientPublicKeyB64u),
      vectors.transferUuid,
      vectors.quorumShareWrap.ceremonyId,
      vectors.quorumShareWrap.memberUserId,
      {
        ephemeralPublicKey: decodeBase64Url(
          vectors.recipientAck.ephemeralPublicKeyB64u,
        ),
        ephemeralPrivateKeyPkcs8: decodeBase64Url(
          vectors.recipientAck.ephemeralPrivateKeyPkcs8B64u,
        ),
        iv: decodeBase64Url(vectors.quorumShareWrap.rewrapIvB64u),
      },
    );
    expect(encodeBase64Url(rewrapped.rewrappedShare)).toBe(
      vectors.quorumShareWrap.rewrappedCeremonyShareB64u,
    );

    const unwrappedCeremony = await unwrapCeremonyQuorumShare(
      decodeBase64Url(vectors.quorumShareWrap.rewrappedCeremonyShareB64u),
      decodeBase64Url(vectors.recipientAck.ephemeralPublicKeyB64u),
      decodeBase64Url(vectors.asymmetricX25519.recipientPrivateKeyPkcs8B64u),
      vectors.transferUuid,
      vectors.quorumShareWrap.ceremonyId,
      vectors.quorumShareWrap.memberUserId,
    );
    expect(unwrappedCeremony.index).toBe(shares[0]!.index);
    expect(unwrappedCeremony.data).toEqual(shares[0]!.data);
  });

  it("verifies frozen Ephemeral Exchange Room (gateward-v1-room-*) golden vectors", async () => {
    const roomKey = decodeBase64Url(vectors.mtkB64u);
    const pinKey = decodeBase64Url(vectors.pinKeyB64u);
    const er = vectors.exchangeRoom;

    const accessVerifier = await deriveRoomAccessVerifier(
      roomKey,
      er.roomId,
      pinKey,
    );
    expect(encodeBase64Url(accessVerifier)).toBe(er.accessVerifierB64u);

    const decMeta = await decryptRoomMetadata(
      decodeBase64Url(er.encryptedRoomMetaB64u),
      roomKey,
      er.roomId,
      pinKey,
    );
    expect(decMeta).toEqual(er.roomMetaPlain);

    const unwrapped = await unwrapRoomKeyForMember(
      decodeBase64Url(er.wrappedPinRoomKeyB64u),
      decodeBase64Url(vectors.recipientAck.ephemeralPublicKeyB64u),
      decodeBase64Url(vectors.asymmetricX25519.recipientPrivateKeyPkcs8B64u),
      er.roomId,
      vectors.asymmetricX25519.memberUserId,
    );
    expect(unwrapped.roomKey).toEqual(roomKey);
    expect(unwrapped.pinKey).toEqual(pinKey);

    const itemSubkeys = await deriveRoomItemKeys(
      roomKey,
      er.roomId,
      er.itemId,
      pinKey,
    );
    const decItemMeta = await decryptRoomItemMetadata(
      decodeBase64Url(er.itemMetaEncryptedB64u),
      itemSubkeys.itemMetaKey,
      er.roomId,
      er.itemId,
    );
    expect(decItemMeta).toEqual(er.itemMetaPlain);

    const decNote = await decryptRoomNote(
      decodeBase64Url(er.noteEncryptedB64u),
      itemSubkeys.itemPayloadKey,
      er.roomId,
      er.itemId,
    );
    expect(decNote).toBe(er.noteText);
  });
});
