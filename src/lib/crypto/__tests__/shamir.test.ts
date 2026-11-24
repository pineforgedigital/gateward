import { describe, expect, it } from "vitest";
import {
  combineShares,
  gf256Add,
  gf256Div,
  gf256Inv,
  gf256Mul,
  packQuorumShare,
  splitSecret,
  unpackQuorumShare,
} from "@/lib/crypto";

describe("GF(256) Shamir secret sharing (polynomial 0x11b)", () => {
  it("satisfies finite field identities across all non-zero GF(2^8) elements", () => {
    expect(gf256Add(0x57, 0x57)).toBe(0);
    expect(gf256Mul(0x57, 0x83)).toBe(0xc1);

    for (let a = 1; a <= 255; a++) {
      const inv = gf256Inv(a);
      expect(gf256Mul(a, inv)).toBe(1);
      expect(gf256Div(a, a)).toBe(1);
      expect(gf256Add(a, a)).toBe(0);
    }

    // Commutativity, associativity, distributivity spot checks
    const a = 0x53;
    const b = 0xca;
    const c = 0x19;
    expect(gf256Mul(a, b)).toBe(gf256Mul(b, a));
    expect(gf256Mul(gf256Mul(a, b), c)).toBe(gf256Mul(a, gf256Mul(b, c)));
    expect(gf256Mul(a, gf256Add(b, c))).toBe(
      gf256Add(gf256Mul(a, b), gf256Mul(a, c)),
    );
    expect(() => gf256Inv(0)).toThrow();
  });

  it("reconstructs MTK from every subset of size M for 2-of-3, 3-of-5, and 5-of-5", () => {
    const secret = globalThis.crypto.getRandomValues(new Uint8Array(32));

    // 2-of-3: every pair reconstructs identical secret
    const shares2of3 = splitSecret(secret, 2, 3);
    expect(shares2of3).toHaveLength(3);
    for (let i = 0; i < shares2of3.length; i++) {
      for (let j = i + 1; j < shares2of3.length; j++) {
        const reconstructed = combineShares([shares2of3[i]!, shares2of3[j]!]);
        expect(reconstructed).toEqual(secret);
      }
    }

    // 3-of-5: single or 2 shares fail to yield original secret; every 3-subset succeeds
    const shares3of5 = splitSecret(secret, 3, 5);
    const twoOnly = combineShares([shares3of5[0]!, shares3of5[1]!]);
    expect(twoOnly).not.toEqual(secret);

    for (let i = 0; i < 5; i++) {
      for (let j = i + 1; j < 5; j++) {
        for (let k = j + 1; k < 5; k++) {
          const recovered = combineShares([
            shares3of5[i]!,
            shares3of5[j]!,
            shares3of5[k]!,
          ]);
          expect(recovered).toEqual(secret);
        }
      }
    }

    // 5-of-5: requires all 5
    const shares5of5 = splitSecret(secret, 5, 5);
    expect(combineShares(shares5of5.slice(0, 4))).not.toEqual(secret);
    expect(combineShares(shares5of5)).toEqual(secret);
  });

  it("rejects duplicate share indices, insufficient shares, and tampered share bytes", () => {
    const secret = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const shares = splitSecret(secret, 2, 3);

    expect(() => combineShares([shares[0]!])).toThrow();
    expect(() =>
      combineShares([
        shares[0]!,
        { index: shares[0]!.index, data: new Uint8Array(shares[0]!.data) },
      ]),
    ).toThrow();
    expect(() => splitSecret(secret, 1, 3)).toThrow();
    expect(() => splitSecret(secret, 4, 3)).toThrow();
    expect(() => splitSecret(secret, 2, 11)).toThrow();

    // Tampering 1 byte of share 2 alters reconstructed secret
    const tamperedData = new Uint8Array(shares[1]!.data);
    tamperedData[0] = (tamperedData[0] ?? 0) ^ 0x01;
    const wrong = combineShares([
      shares[0]!,
      { index: shares[1]!.index, data: tamperedData },
    ]);
    expect(wrong).not.toEqual(secret);

    // Pack / unpack roundtrip
    const packed = packQuorumShare(shares[0]!);
    expect(packed.byteLength).toBe(33);
    const unpacked = unpackQuorumShare(packed);
    expect(unpacked.index).toBe(shares[0]!.index);
    expect(unpacked.data).toEqual(shares[0]!.data);
  });
});
