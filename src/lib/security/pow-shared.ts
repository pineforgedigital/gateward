export const POW_CHALLENGE_HEADER = "x-gateward-pow-challenge";
export const POW_NONCE_HEADER = "x-gateward-pow-nonce";

export const POW_PURPOSES = [
  "dropbox_init",
  "otp_request",
  "auth_signup",
  "room_access",
  "password_reset",
  "abuse_report",
] as const;

export type PowPurpose = (typeof POW_PURPOSES)[number];

export interface PowChallengeResponse {
  readonly challenge: string;
  readonly difficulty_bits: number;
  readonly expires_at: number;
  readonly purpose: PowPurpose;
}

const utf8Encoder = new TextEncoder();

export function isValidPowPurpose(value: string): value is PowPurpose {
  return (POW_PURPOSES as readonly string[]).includes(value);
}

/**
 * Counts leading zero bits in a byte array (`0..bytes.length * 8`).
 */
export function countLeadingZeroBits(bytes: Uint8Array): number {
  let zeroBits = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]!;
    if (byte === 0) {
      zeroBits += 8;
      continue;
    }
    for (let bit = 7; bit >= 0; bit--) {
      if ((byte & (1 << bit)) === 0) {
        zeroBits += 1;
      } else {
        return zeroBits;
      }
    }
  }
  return zeroBits;
}

/**
 * Pure Web Crypto SHA-256 Proof-of-Work solver finding a hex nonce `n` such that
 * `SHA-256(UTF8("${challenge}:${n}"))` has at least `difficultyBits` leading zero bits.
 */
export async function solvePowChallenge(
  challenge: string,
  difficultyBits: number,
  maxIterations?: number,
): Promise<string> {
  if (difficultyBits <= 0) {
    return "0";
  }
  const boundedBits = Math.min(256, Math.max(0, Math.floor(difficultyBits)));
  const effectiveMaxIterations =
    maxIterations ??
    Math.max(20_000_000, Math.min(100_000_000, 2 ** Math.min(boundedBits, 25) * 4));

  for (let counter = 0; counter < effectiveMaxIterations; counter++) {
    const nonce = counter.toString(16);
    const input = utf8Encoder.encode(`${challenge}:${nonce}`);
    const digestBuf = await crypto.subtle.digest("SHA-256", input);
    const digest = new Uint8Array(digestBuf);
    if (countLeadingZeroBits(digest) >= boundedBits) {
      return nonce;
    }
  }

  throw new Error("Proof-of-Work solver exceeded maximum iteration limit.");
}
