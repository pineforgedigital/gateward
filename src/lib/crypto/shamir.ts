import { GatewardCryptoError, MTK_BYTES } from "./constants";

export const SHAMIR_MIN_THRESHOLD = 2;
export const SHAMIR_MAX_SHARES = 10;
export const QUORUM_SHARE_PAYLOAD_BYTES = 1 + MTK_BYTES; // 1B shareIndex || 32B shareData = 33B

export interface ShamirShare {
  readonly index: number; // X-coordinate in 1..255
  readonly data: Uint8Array<ArrayBuffer>;
}

export interface ShamirSplitOptions {
  readonly randomBytes?: (length: number) => Uint8Array;
}

/**
 * Adds two elements in GF(2^8).
 */
export function gf256Add(a: number, b: number): number {
  return (a ^ b) & 0xff;
}

/**
 * Constant-iteration Russian peasant multiplication in GF(2^8) using AES
 * irreducible polynomial 0x11b (x^8 + x^4 + x^3 + x + 1), avoiding lookup tables.
 */
export function gf256Mul(a: number, b: number): number {
  let x = a & 0xff;
  let y = b & 0xff;
  let product = 0;

  for (let bit = 0; bit < 8; bit++) {
    const lsbMask = -(y & 1);
    product ^= x & lsbMask;

    const hiMask = -((x >> 7) & 1);
    x = ((x << 1) ^ (0x1b & hiMask)) & 0xff;
    y >>= 1;
  }

  return product & 0xff;
}

/**
 * Raises `base` to integer `exp >= 0` in GF(2^8) via binary exponentiation.
 */
export function gf256Pow(base: number, exp: number): number {
  let result = 1;
  let cur = base & 0xff;
  let e = exp >>> 0;

  while (e > 0) {
    if ((e & 1) === 1) {
      result = gf256Mul(result, cur);
    }
    cur = gf256Mul(cur, cur);
    e >>>= 1;
  }
  return result & 0xff;
}

/**
 * Computes multiplicative inverse `a^(-1) = a^254` in GF(2^8).
 */
export function gf256Inv(a: number): number {
  const normalized = a & 0xff;
  if (normalized === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Division by zero in GF(256) arithmetic.",
    );
  }
  return gf256Pow(normalized, 254);
}

/**
 * Computes `numerator / denominator` in GF(2^8).
 */
export function gf256Div(numerator: number, denominator: number): number {
  return gf256Mul(numerator, gf256Inv(denominator));
}

/**
 * Splits `secret` into `totalShares` M-of-N Shamir shares over GF(2^8) (`0x11b`).
 * Polynomial coefficients are explicitly zeroed in `finally`.
 */
export function splitSecret(
  secret: Uint8Array,
  threshold: number,
  totalShares: number,
  options?: ShamirSplitOptions,
): ShamirShare[] {
  if (secret.byteLength < 1) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Secret to split must be at least 1 byte.",
    );
  }
  if (
    !Number.isInteger(threshold) ||
    !Number.isInteger(totalShares) ||
    threshold < SHAMIR_MIN_THRESHOLD ||
    totalShares > SHAMIR_MAX_SHARES ||
    threshold > totalShares
  ) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Shamir quorum must satisfy ${SHAMIR_MIN_THRESHOLD} <= M <= N <= ${SHAMIR_MAX_SHARES}.`,
    );
  }

  const secretLength = secret.byteLength;
  const randomDegreeCount = threshold - 1;
  const rng =
    options?.randomBytes ??
    ((len: number) => globalThis.crypto.getRandomValues(new Uint8Array(len)));

  const rawCoeffs = rng(secretLength * randomDegreeCount);
  if (rawCoeffs.byteLength !== secretLength * randomDegreeCount) {
    rawCoeffs.fill(0);
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Random byte source returned unexpected length for Shamir coefficients.",
    );
  }
  const coeffs = new Uint8Array(rawCoeffs);
  if (!options?.randomBytes) {
    rawCoeffs.fill(0);
  }

  try {
    const shareBuffers = Array.from(
      { length: totalShares },
      () => new Uint8Array(secretLength),
    );

    for (let byteIdx = 0; byteIdx < secretLength; byteIdx++) {
      const a0 = secret[byteIdx]! & 0xff;
      const coeffBase = byteIdx * randomDegreeCount;

      for (let sharePos = 0; sharePos < totalShares; sharePos++) {
        const x = sharePos + 1; // Non-zero evaluation points 1..N
        let y = 0;
        for (let deg = randomDegreeCount - 1; deg >= 0; deg--) {
          const coeff = coeffs[coeffBase + deg]! & 0xff;
          y = gf256Add(gf256Mul(y, x), coeff);
        }
        y = gf256Add(gf256Mul(y, x), a0);
        shareBuffers[sharePos]![byteIdx] = y;
      }
    }

    return shareBuffers.map((data, idx) => ({
      index: idx + 1,
      data,
    }));
  } finally {
    coeffs.fill(0);
  }
}

/**
 * Reconstructs the original secret at `x = 0` from any M valid GF(2^8) Shamir shares
 * via Lagrange interpolation.
 */
export function combineShares(
  shares: readonly ShamirShare[],
): Uint8Array<ArrayBuffer> {
  if (shares.length < SHAMIR_MIN_THRESHOLD) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `At least ${SHAMIR_MIN_THRESHOLD} Shamir shares are required to combine.`,
    );
  }

  const secretLength = shares[0]!.data.byteLength;
  if (secretLength < 1) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Shamir share payload cannot be empty.",
    );
  }

  const seenIndices = new Set<number>();
  for (const share of shares) {
    if (!Number.isInteger(share.index) || share.index < 1 || share.index > 255) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        "Each Shamir share index must be an integer between 1 and 255.",
      );
    }
    if (seenIndices.has(share.index)) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        `Duplicate Shamir share index: ${share.index}.`,
      );
    }
    if (share.data.byteLength !== secretLength) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        "All Shamir shares must have identical byte lengths.",
      );
    }
    seenIndices.add(share.index);
  }

  const lagrangeWeights = new Uint8Array(shares.length);
  try {
    for (let j = 0; j < shares.length; j++) {
      const xj = shares[j]!.index;
      let numerator = 1;
      let denominator = 1;
      for (let m = 0; m < shares.length; m++) {
        if (m === j) continue;
        const xm = shares[m]!.index;
        numerator = gf256Mul(numerator, xm);
        denominator = gf256Mul(denominator, gf256Add(xm, xj));
      }
      lagrangeWeights[j] = gf256Div(numerator, denominator);
    }

    const secret = new Uint8Array(secretLength);
    for (let byteIdx = 0; byteIdx < secretLength; byteIdx++) {
      let acc = 0;
      for (let j = 0; j < shares.length; j++) {
        const yj = shares[j]!.data[byteIdx]!;
        acc = gf256Add(acc, gf256Mul(yj, lagrangeWeights[j]!));
      }
      secret[byteIdx] = acc;
    }

    return secret;
  } finally {
    lagrangeWeights.fill(0);
  }
}

/**
 * Serializes an MTK Shamir share as `[1B shareIndex || 32B shareData]` (`33` bytes).
 */
export function packQuorumShare(share: ShamirShare): Uint8Array<ArrayBuffer> {
  if (
    !Number.isInteger(share.index) ||
    share.index < 1 ||
    share.index > SHAMIR_MAX_SHARES
  ) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Quorum share index must be an integer between 1 and ${SHAMIR_MAX_SHARES}.`,
    );
  }
  if (share.data.byteLength !== MTK_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Quorum share payload must be ${MTK_BYTES} bytes.`,
    );
  }
  const packed = new Uint8Array(QUORUM_SHARE_PAYLOAD_BYTES);
  packed[0] = share.index;
  packed.set(share.data, 1);
  return packed;
}

/**
 * Parses `[1B shareIndex || 32B shareData]` (`33` bytes) into a validated `ShamirShare`.
 */
export function unpackQuorumShare(packed: Uint8Array): ShamirShare {
  if (packed.byteLength !== QUORUM_SHARE_PAYLOAD_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Quorum share wire payload must be ${QUORUM_SHARE_PAYLOAD_BYTES} bytes.`,
    );
  }
  const index = packed[0]!;
  if (index < 1 || index > SHAMIR_MAX_SHARES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Unpacked quorum share index (${index}) is out of range 1..${SHAMIR_MAX_SHARES}.`,
    );
  }
  const data = new Uint8Array(MTK_BYTES);
  data.set(packed.subarray(1));
  return { index, data };
}
