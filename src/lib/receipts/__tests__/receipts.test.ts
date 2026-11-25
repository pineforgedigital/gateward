import { describe, expect, it } from "vitest";
import {
  getReceiptPublicKeyInfo,
  signRoomReceipt,
  signTransferReceipt,
} from "@/lib/receipts/ed25519";
import {
  RECEIPT_VERSION,
  ROOM_RECEIPT_VERSION,
  verifySignedReceipt,
} from "@/lib/receipts/verify";

describe("Ed25519 Signed Delivery & Shredding Receipts", () => {
  it("signs and verifies a canonical shredding receipt and rejects tampering or wrong keys", async () => {
    const env = {
      NODE_ENV: "development",
      IP_HASH_PEPPER: "unit-test-pepper-000000000000000000000000",
    };

    const pubInfo = await getReceiptPublicKeyInfo(env);
    expect(pubInfo.algorithm).toBe("Ed25519");
    expect(pubInfo.key_id.startsWith("gw-ed25519-")).toBe(true);

    const envelope = await signTransferReceipt(
      {
        version: RECEIPT_VERSION,
        transfer_id: "11111111-2222-4333-8444-555555555555",
        direction: "outbound_link",
        status: "burned",
        created_at: "2026-11-24T12:00:00.000Z",
        revealed_at: "2026-11-24T12:01:00.000Z",
        burned_at: "2026-11-24T12:01:01.000Z",
        storage_purged_at: "2026-11-24T12:01:02.000Z",
        chunk_count: 1,
        envelopes_purged: true,
        audit_event_hashes: ["a".repeat(64), "b".repeat(64)],
        issued_at: "2026-11-24T12:05:00.000Z",
      },
      env,
    );

    const okRes = await verifySignedReceipt(envelope, pubInfo.public_key_raw);
    expect(okRes.valid).toBe(true);
    expect(okRes.transferId).toBe("11111111-2222-4333-8444-555555555555");

    const tampered = {
      ...envelope,
      receipt: {
        ...envelope.receipt,
        chunk_count: 99,
      },
    };
    const tamperedRes = await verifySignedReceipt(tampered);
    expect(tamperedRes.valid).toBe(false);

    const otherPub = await getReceiptPublicKeyInfo({
      NODE_ENV: "development",
      IP_HASH_PEPPER: "different-pepper-000000000000000000000000",
    });
    const wrongKeyRes = await verifySignedReceipt(
      envelope,
      otherPub.public_key_raw,
    );
    expect(wrongKeyRes.valid).toBe(false);
  });

  it("fails closed in production when RECEIPT_SIGNING_PRIVATE_KEY is missing on non-localhost origin", async () => {
    await expect(
      getReceiptPublicKeyInfo({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://gateward.dev",
      }),
    ).rejects.toThrow();
  });

  it("signs and verifies a canonical gateward-room-receipt-v1 shredding receipt and rejects tampering", async () => {
    const env = {
      NODE_ENV: "development",
      IP_HASH_PEPPER: "unit-test-pepper-000000000000000000000000",
    };

    const envelope = await signRoomReceipt(
      {
        version: ROOM_RECEIPT_VERSION,
        room_id: "22222222-3333-4444-8555-666666666666",
        status: "burned",
        created_at: "2026-11-24T12:00:00.000Z",
        burned_at: "2026-11-24T12:10:00.000Z",
        storage_purged_at: "2026-11-24T12:10:01.000Z",
        item_count: 4,
        chunks_purged: true,
        envelopes_purged: true,
        audit_event_hashes: ["c".repeat(64), "d".repeat(64)],
        issued_at: "2026-11-24T12:11:00.000Z",
      },
      env,
    );

    const okRes = await verifySignedReceipt(envelope);
    expect(okRes.valid).toBe(true);
    expect(okRes.receiptType).toBe("room");
    expect(okRes.roomId).toBe("22222222-3333-4444-8555-666666666666");

    const tampered = {
      ...envelope,
      receipt: {
        ...envelope.receipt,
        item_count: 0,
      },
    };
    expect((await verifySignedReceipt(tampered)).valid).toBe(false);
  });
});
