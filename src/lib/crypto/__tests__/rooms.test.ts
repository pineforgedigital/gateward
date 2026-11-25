import { describe, expect, it } from "vitest";
import {
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  decodeRoomKey,
  decryptChunk,
  decryptRoomItemMetadata,
  decryptRoomMetadata,
  decryptRoomNote,
  deriveRoomAccessVerifier,
  deriveRoomItemKeys,
  deriveSplitPinKeys,
  encodeRoomKey,
  encryptChunk,
  encryptRoomItemMetadata,
  encryptRoomMetadata,
  encryptRoomNote,
  generateIdentityKeyPair,
  generatePinSalt,
  generateRoomKey,
  ROOM_WRAPPED_KEY_BYTES,
  ROOM_WRAPPED_KEY_PIN_BYTES,
  unwrapRoomKeyForMember,
  wrapRoomKeyForMember,
} from "@/lib/crypto";

describe("Ephemeral Client Exchange Room Cryptography (rooms.ts)", () => {
  const roomId = "22222222-3333-4444-8555-666666666666";
  const otherRoomId = "99999999-3333-4444-8555-666666666666";
  const itemId1 = "aaaa1111-2222-4333-8444-555555555555";
  const itemId2 = "bbbb1111-2222-4333-8444-555555555555";

  it("derives deterministic Knowledge-of-Key verifiers bound to roomId and optional PIN", async () => {
    const key = generateRoomKey();
    const encoded = encodeRoomKey(key);
    expect(decodeRoomKey(encoded)).toEqual(key);

    const vNoPin = await deriveRoomAccessVerifier(key, roomId);
    expect(vNoPin.byteLength).toBe(32);
    expect(await deriveRoomAccessVerifier(key, roomId)).toEqual(vNoPin);
    expect(await deriveRoomAccessVerifier(key, otherRoomId)).not.toEqual(vNoPin);

    const pinSalt = generatePinSalt();
    const pin = await deriveSplitPinKeys("654321", pinSalt);
    const vWithPin = await deriveRoomAccessVerifier(key, roomId, pin.pinKey);
    expect(vWithPin).not.toEqual(vNoPin);
  });

  it("isolates per-item HKDF subkeys and round-trips metadata, notes, chunks, and rejects AAD tampering", async () => {
    const roomKey = generateRoomKey();
    const pin = await deriveSplitPinKeys("889900", generatePinSalt());

    const encRoomMeta = await encryptRoomMetadata(
      { version: 1, title: "Q1 Tax Engagement", description: "Confidential" },
      roomKey,
      roomId,
      pin.pinKey,
    );
    const decRoomMeta = await decryptRoomMetadata(
      encRoomMeta,
      roomKey,
      roomId,
      pin.pinKey,
    );
    expect(decRoomMeta).toEqual({
      version: 1,
      title: "Q1 Tax Engagement",
      description: "Confidential",
    });

    // Wrong roomId or omitted pinKey must reject AES-GCM decryption
    await expect(
      decryptRoomMetadata(encRoomMeta, roomKey, roomId),
    ).rejects.toThrow();
    await expect(
      decryptRoomMetadata(encRoomMeta, roomKey, otherRoomId, pin.pinKey),
    ).rejects.toThrow();

    const item1Keys = await deriveRoomItemKeys(roomKey, roomId, itemId1, pin.pinKey);
    const item2Keys = await deriveRoomItemKeys(roomKey, roomId, itemId2, pin.pinKey);

    const encNote = await encryptRoomNote(
      "Uploaded signed W-9",
      item1Keys.itemPayloadKey,
      roomId,
      itemId1,
    );
    expect(
      await decryptRoomNote(encNote, item1Keys.itemPayloadKey, roomId, itemId1),
    ).toBe("Uploaded signed W-9");
    await expect(
      decryptRoomNote(encNote, item2Keys.itemPayloadKey, roomId, itemId2),
    ).rejects.toThrow();
    await expect(
      decryptRoomNote(encNote, item1Keys.itemPayloadKey, roomId, itemId2),
    ).rejects.toThrow();

    const filePlain = new TextEncoder().encode("client-pdf-payload-bytes");
    const encItemMeta = await encryptRoomItemMetadata(
      {
        version: 1,
        kind: "file",
        filename: "w9.pdf",
        mimeType: "application/pdf",
        originalSizeBytes: filePlain.byteLength,
        chunkCount: calculateChunkCount(filePlain.byteLength),
        chunkSizeBytes: CHUNK_SIZE_BYTES,
      },
      item2Keys.itemMetaKey,
      roomId,
      itemId2,
    );
    expect(
      await decryptRoomItemMetadata(encItemMeta, item2Keys.itemMetaKey, roomId, itemId2),
    ).toMatchObject({ kind: "file", filename: "w9.pdf" });

    const encChunk = await encryptChunk({
      plaintext: filePlain,
      payloadKey: item2Keys.itemPayloadKey,
      transferUuid: itemId2,
      chunkIndex: 0,
      isLastChunk: true,
    });
    const decChunk = await decryptChunk({
      ciphertext: encChunk,
      payloadKey: item2Keys.itemPayloadKey,
      transferUuid: itemId2,
      chunkIndex: 0,
      isLastChunk: true,
    });
    expect(decChunk).toEqual(filePlain);
  });

  it("wraps and unwraps 32B roomKey (60B wire) and 64B PIN-mixed roomKey||pinKey (92B wire) via X25519", async () => {
    const member = await generateIdentityKeyPair();
    const memberUserId = "cccccccc-1111-4222-8333-444444444444";
    const roomKey = generateRoomKey();

    const wrapNoPin = await wrapRoomKeyForMember(
      roomKey,
      member.publicKey,
      roomId,
      memberUserId,
    );
    expect(wrapNoPin.wrappedRoomKey.byteLength).toBe(ROOM_WRAPPED_KEY_BYTES);

    const unwrappedNoPin = await unwrapRoomKeyForMember(
      wrapNoPin.wrappedRoomKey,
      wrapNoPin.ephemeralPublicKey,
      member.privateKeyPkcs8,
      roomId,
      memberUserId,
    );
    expect(unwrappedNoPin.roomKey).toEqual(roomKey);
    expect(unwrappedNoPin.pinKey).toBeUndefined();

    const pin = await deriveSplitPinKeys("112233", generatePinSalt());
    const wrapWithPin = await wrapRoomKeyForMember(
      roomKey,
      member.publicKey,
      roomId,
      memberUserId,
      pin.pinKey,
    );
    expect(wrapWithPin.wrappedRoomKey.byteLength).toBe(
      ROOM_WRAPPED_KEY_PIN_BYTES,
    );

    const unwrappedWithPin = await unwrapRoomKeyForMember(
      wrapWithPin.wrappedRoomKey,
      wrapWithPin.ephemeralPublicKey,
      member.privateKeyPkcs8,
      roomId,
      memberUserId,
    );
    expect(unwrappedWithPin.roomKey).toEqual(roomKey);
    expect(unwrappedWithPin.pinKey).toEqual(pin.pinKey);

    // Wrong recipient user AAD fails decryption
    await expect(
      unwrapRoomKeyForMember(
        wrapWithPin.wrappedRoomKey,
        wrapWithPin.ephemeralPublicKey,
        member.privateKeyPkcs8,
        roomId,
        "dddddddd-1111-4222-8333-444444444444",
      ),
    ).rejects.toThrow();
  });
});
