import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createBatchSchema,
  sendBatchDropboxInviteSchema,
} from "../validation";
import {
  decryptBatchLabel,
  decodeBase64Url,
  encodeBase64Url,
  encryptBatchLabel,
  encryptTransferLabel,
  preparePasswordChangeRotation,
  preparePasswordRotationFromUnlockedVault,
} from "@/lib/crypto";
import { checkBatchCreateEntitlement } from "@/lib/entitlements/enforce";
import { getPlanLimits } from "@/lib/entitlements/plans";

describe("M16 Batch Validation, Entitlements & KEK Label Rotation", () => {
  it("validates modes, UUIDs, recipient cap, and target_dropbox_id scoping", () => {
    const validTransfer = createBatchSchema.safeParse({
      mode: "transfer",
      recipient_count: 10,
      matter_id: randomUUID(),
      organization_id: randomUUID(),
      encrypted_batch_label: encodeBase64Url(new Uint8Array(40)),
    });
    expect(validTransfer.success).toBe(true);

    const dropboxIdOnTransfer = createBatchSchema.safeParse({
      mode: "transfer",
      recipient_count: 2,
      target_dropbox_id: randomUUID(),
    });
    expect(dropboxIdOnTransfer.success).toBe(false);

    const overHardCap = createBatchSchema.safeParse({
      mode: "dropbox_invite",
      recipient_count: 51,
    });
    expect(overHardCap.success).toBe(false);

    const validInvite = sendBatchDropboxInviteSchema.safeParse({
      recipient_email: "  Client@Example.COM ",
      dropbox_id: randomUUID(),
      custom_note: "Please upload signed tax packet.",
    });
    expect(validInvite.success).toBe(true);
    if (validInvite.success) {
      expect(validInvite.data.recipient_email).toBe("client@example.com");
    }
  });

  it("enforces Free/Pro/Team batch recipient and active-transfer limits", () => {
    expect(getPlanLimits("free").maxBatchRecipients).toBe(5);
    expect(getPlanLimits("pro").maxBatchRecipients).toBe(25);
    expect(getPlanLimits("team").maxBatchRecipients).toBe(50);

    const freeOverBatch = checkBatchCreateEntitlement("free", {
      recipientCount: 6,
      currentActiveTransfers: 0,
      mode: "transfer",
    });
    expect(freeOverBatch?.code).toBe("MAX_BATCH_RECIPIENTS");

    const freeOverActive = checkBatchCreateEntitlement("free", {
      recipientCount: 3,
      currentActiveTransfers: 3,
      mode: "transfer",
    });
    expect(freeOverActive?.code).toBe("MAX_ACTIVE_TRANSFERS");

    const freeDropboxOk = checkBatchCreateEntitlement("free", {
      recipientCount: 5,
      currentActiveTransfers: 5,
      mode: "dropbox_invite",
    });
    expect(freeDropboxOk).toBeNull();

    const proOverBatch = checkBatchCreateEntitlement("pro", {
      recipientCount: 26,
      currentActiveTransfers: 0,
      mode: "transfer",
    });
    expect(proOverBatch?.code).toBe("MAX_BATCH_RECIPIENTS");

    const teamOk = checkBatchCreateEntitlement("team", {
      recipientCount: 50,
      currentActiveTransfers: 100,
      mode: "transfer",
    });
    expect(teamOk).toBeNull();
  });

  it("round-trips encrypted batch labels with AAD binding and re-wraps across Tier 1 & Tier 2 resets", async () => {
    const userId = randomUUID();
    const batchId = randomUUID();
    const transferId = randomUUID();
    const oldKek = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const keyPair = (await crypto.subtle.generateKey(
      { name: "X25519" },
      true,
      ["deriveBits"],
    )) as CryptoKeyPair;
    const activePrivateKeyPkcs8 = new Uint8Array(
      await crypto.subtle.exportKey("pkcs8", keyPair.privateKey),
    );

    const encryptedBatch = await encryptBatchLabel(
      { version: 1, label: "Q4 K-1 Packets", tags: ["tax", "2026"] },
      oldKek,
      batchId,
      userId,
    );
    const encryptedTransfer = await encryptTransferLabel(
      { version: 1, label: "Alice Chen", tags: [] },
      oldKek,
      transferId,
      userId,
    );

    const roundTrip = await decryptBatchLabel(
      encryptedBatch,
      oldKek,
      batchId,
      userId,
    );
    expect(roundTrip.label).toBe("Q4 K-1 Packets");
    expect(roundTrip.tags).toEqual(["tax", "2026"]);

    await expect(
      decryptBatchLabel(encryptedBatch, oldKek, randomUUID(), userId),
    ).rejects.toThrow();
    await expect(
      decryptBatchLabel(encryptedBatch, oldKek, batchId, randomUUID()),
    ).rejects.toThrow();

    // Tier 1 / unlocked vault rotation re-wraps labeledBatches
    const newPassword = "Correct-Horse-Battery-Staple-99!";
    const rotated1 = await preparePasswordRotationFromUnlockedVault({
      userId,
      currentKek: oldKek,
      activePrivateKeyPkcs8,
      newPassword,
      labeledTransfers: [
        {
          id: transferId,
          encrypted_sender_label: encodeBase64Url(encryptedTransfer),
        },
      ],
      labeledBatches: [
        {
          id: batchId,
          encrypted_batch_label: encodeBase64Url(encryptedBatch),
        },
      ],
      iterations: 100_000,
    });

    expect(rotated1.rewrappedBatches).toHaveLength(1);
    expect(rotated1.rewrappedBatches[0]?.batch_id).toBe(batchId);
    const decAfterTier1 = await decryptBatchLabel(
      decodeBase64Url(rotated1.rewrappedBatches[0]!.encrypted_batch_label),
      rotated1.newKek,
      batchId,
      userId,
    );
    expect(decAfterTier1.label).toBe("Q4 K-1 Packets");

    // Tier 2 password change rotation re-wraps both encrypted labels
    const rotated2 = await preparePasswordChangeRotation({
      userId,
      currentPassword: newPassword,
      newPassword: "New-Correct-Horse-Battery-Staple-100!",
      currentKdfSaltB64: rotated1.newKdfSaltB64u,
      currentEncryptedPrivateKeyB64: rotated1.newEncryptedPrivateKeyB64u,
      labeledTransfers: rotated1.rewrappedLabels.map((t) => ({
        id: t.transfer_id,
        encrypted_sender_label: t.encrypted_sender_label,
      })),
      labeledBatches: rotated1.rewrappedBatches.map((b) => ({
        id: b.batch_id,
        encrypted_batch_label: b.encrypted_batch_label,
      })),
      iterations: 100_000,
    });

    expect(rotated2.rewrappedBatches).toHaveLength(1);
    expect(rotated2.rewrappedBatches[0]?.batch_id).toBe(batchId);
    const decAfterTier2 = await decryptBatchLabel(
      decodeBase64Url(rotated2.rewrappedBatches[0]!.encrypted_batch_label),
      rotated2.newKek,
      batchId,
      userId,
    );
    expect(decAfterTier2.label).toBe("Q4 K-1 Packets");
  });
});
