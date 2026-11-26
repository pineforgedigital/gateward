import { describe, expect, it } from "vitest";
import {
  deriveSplitPasswordKeys,
  encryptOrgMatterMeta,
  encryptPersonalMatterMeta,
  decryptOrgMatterMeta,
  decryptPersonalMatterMeta,
  generateKdfSalt,
  generateMatterKey,
  generateIdentityKeyPair,
  unwrapMatterKeyForMember,
  wrapMatterKeyForMembers,
} from "../index";

describe("Zero-Knowledge Matters Cryptography", () => {
  it("encrypts and decrypts personal matter metadata under Vault KEK with strict AAD binding", async () => {
    const salt = generateKdfSalt();
    const { kek } = await deriveSplitPasswordKeys(
      "correct-horse-battery-staple",
      salt,
    );
    const matterId = "11111111-1111-4111-8111-111111111111";
    const userId = "22222222-2222-4222-8222-222222222222";

    const encrypted = await encryptPersonalMatterMeta(
      {
        version: 1,
        title: "Acme Holdings LLC",
        clientRef: "TAX-2026-Q4",
        notes: "K-1 packets and partner signature checklist",
      },
      kek,
      matterId,
      userId,
    );

    const decrypted = await decryptPersonalMatterMeta(
      encrypted,
      kek,
      matterId,
      userId,
    );
    expect(decrypted.title).toBe("Acme Holdings LLC");
    expect(decrypted.clientRef).toBe("TAX-2026-Q4");
    expect(decrypted.notes).toBe("K-1 packets and partner signature checklist");

    // Wrong matterId AAD must reject cleanly
    await expect(
      decryptPersonalMatterMeta(
        encrypted,
        kek,
        "33333333-3333-4333-8333-333333333333",
        userId,
      ),
    ).rejects.toThrow();

    // Wrong userId AAD must reject cleanly
    await expect(
      decryptPersonalMatterMeta(
        encrypted,
        kek,
        matterId,
        "44444444-4444-4444-8444-444444444444",
      ),
    ).rejects.toThrow();
  });

  it("wraps organization matter key to multiple active X25519 members and rejects non-recipients", async () => {
    const alice = await generateIdentityKeyPair();
    const bob = await generateIdentityKeyPair();
    const eve = await generateIdentityKeyPair();

    const aliceId = "aaaa1111-1111-4111-8111-111111111111";
    const bobId = "bbbb2222-2222-4222-8222-222222222222";
    const eveId = "eeee3333-3333-4333-8333-333333333333";
    const matterId = "99999999-9999-4999-8999-999999999999";

    const matterKey = generateMatterKey();
    const encrypted = await encryptOrgMatterMeta(
      {
        version: 1,
        title: "Project Horizon M&A",
        clientRef: "MA-2026-09",
      },
      matterKey,
      matterId,
    );

    const envelopes = await wrapMatterKeyForMembers(
      matterKey,
      [
        { userId: aliceId, publicKey: alice.publicKey, keyVersion: 1 },
        { userId: bobId, publicKey: bob.publicKey, keyVersion: 2 },
      ],
      matterId,
    );
    matterKey.fill(0);

    expect(envelopes).toHaveLength(2);

    const bobEnvelope = envelopes.find((e) => e.userId === bobId)!;
    const bobMatterKey = await unwrapMatterKeyForMember(
      bobEnvelope.wrappedMatterKey,
      bobEnvelope.ephemeralPublicKey,
      bob.privateKeyPkcs8,
      matterId,
      bobId,
    );

    const decryptedByBob = await decryptOrgMatterMeta(
      encrypted,
      bobMatterKey,
      matterId,
    );
    bobMatterKey.fill(0);

    expect(decryptedByBob.title).toBe("Project Horizon M&A");
    expect(decryptedByBob.clientRef).toBe("MA-2026-09");

    // Eve cannot unwrap Bob's envelope even with her valid X25519 key
    await expect(
      unwrapMatterKeyForMember(
        bobEnvelope.wrappedMatterKey,
        bobEnvelope.ephemeralPublicKey,
        eve.privateKeyPkcs8,
        matterId,
        eveId,
      ),
    ).rejects.toThrow();
  });
});
