import { describe, expect, it } from "vitest";
import {
  decryptTransferLabel,
  encryptTransferLabel,
  GatewardCryptoError,
  type TransferLabelPayload,
} from "../index";

async function generateTestKek(): Promise<CryptoKey> {
  return globalThis.crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

describe("KEK-Encrypted Transfer Labels (AEAD + AAD binding)", () => {
  const transferUuid = "11111111-1111-4111-8111-111111111111";
  const otherTransferUuid = "22222222-2222-4222-8222-222222222222";
  const ownerUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const otherUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  it("round-trips label, note, and deduplicated tags with fresh random IVs", async () => {
    const kek = await generateTestKek();
    const payload: TransferLabelPayload = {
      version: 1,
      label: "  Acme Corp Q4 Financials  ",
      note: " Sent to CFO ahead of board review. ",
      tags: ["finance", "acme", "Finance", "q4"],
    };

    const blob1 = await encryptTransferLabel(
      payload,
      kek,
      transferUuid,
      ownerUserId,
    );
    const blob2 = await encryptTransferLabel(
      payload,
      kek,
      transferUuid,
      ownerUserId,
    );

    // Random 12-byte IV guarantees distinct ciphertexts for identical input
    expect(blob1.subarray(0, 12)).not.toEqual(blob2.subarray(0, 12));
    expect(blob1).not.toEqual(blob2);

    const decrypted = await decryptTransferLabel(
      blob1,
      kek,
      transferUuid,
      ownerUserId,
    );
    expect(decrypted).toEqual({
      version: 1,
      label: "Acme Corp Q4 Financials",
      note: "Sent to CFO ahead of board review.",
      tags: ["finance", "acme", "q4"],
    });
  });

  it("rejects decryption when transferUuid AAD is swapped across rows", async () => {
    const kek = await generateTestKek();
    const blob = await encryptTransferLabel(
      { version: 1, label: "Row A Secret" },
      kek,
      transferUuid,
      ownerUserId,
    );

    await expect(
      decryptTransferLabel(blob, kek, otherTransferUuid, ownerUserId),
    ).rejects.toThrow(GatewardCryptoError);
  });

  it("rejects decryption when ownerUserId AAD is swapped across accounts", async () => {
    const kek = await generateTestKek();
    const blob = await encryptTransferLabel(
      { version: 1, label: "Alice Private Note" },
      kek,
      transferUuid,
      ownerUserId,
    );

    await expect(
      decryptTransferLabel(blob, kek, transferUuid, otherUserId),
    ).rejects.toThrow(GatewardCryptoError);
  });

  it("rejects decryption with a different KEK", async () => {
    const kek1 = await generateTestKek();
    const kek2 = await generateTestKek();
    const blob = await encryptTransferLabel(
      { version: 1, label: "Key Bound Label" },
      kek1,
      transferUuid,
      ownerUserId,
    );

    await expect(
      decryptTransferLabel(blob, kek2, transferUuid, ownerUserId),
    ).rejects.toThrow(GatewardCryptoError);
  });
});
