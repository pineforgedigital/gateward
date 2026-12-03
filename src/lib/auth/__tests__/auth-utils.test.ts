import { describe, expect, it } from "vitest";
import { encodeBase64Url } from "@/lib/crypto";
import { hashAuthVerifier, verifyAuthVerifier } from "@/lib/auth/password";
import { hashSessionToken } from "@/lib/auth/session";
import {
  loginSchema,
  recoveryCompleteSchema,
  signupSchema,
} from "@/lib/auth/validation";

describe("Argon2id Auth Verifier Hashing", () => {
  it("hashes and verifies client-derived 32-byte authVerifier including non-UTF-8 raw bytes", async () => {
    const rawNonUtf8 = new Uint8Array(32);
    rawNonUtf8.fill(0xff);
    rawNonUtf8[0] = 0xfe;
    const verifier = encodeBase64Url(rawNonUtf8);
    const wrongVerifier = encodeBase64Url(new Uint8Array(32).fill(0x80));

    const storedHash = await hashAuthVerifier(verifier);
    expect(storedHash.startsWith("$argon2id$")).toBe(true);

    expect(await verifyAuthVerifier(storedHash, verifier)).toBe(true);
    expect(await verifyAuthVerifier(storedHash, wrongVerifier)).toBe(false);
  });
});

describe("Session Token Hashing", () => {
  it("produces deterministic 64-char SHA-256 hex digests without exposing raw tokens", () => {
    const token = "opaque-session-token-example-value";
    const h1 = hashSessionToken(token);
    const h2 = hashSessionToken(token);

    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toContain(token);
  });
});

describe("Auth Zod Validation Schemas", () => {
  const validSignup = {
    email: "  Alice@Example.COM ",
    signup_verification_token: encodeBase64Url(new Uint8Array(32).fill(6)),
    auth_verifier: encodeBase64Url(new Uint8Array(32).fill(1)),
    kdf_salt: encodeBase64Url(new Uint8Array(16).fill(2)),
    public_key: encodeBase64Url(new Uint8Array(32).fill(3)),
    encrypted_private_key: encodeBase64Url(new Uint8Array(76).fill(4)),
    recovery_encrypted_private_key: encodeBase64Url(new Uint8Array(76).fill(5)),
    tos_accepted: true as const,
  };

  it("normalizes email and enforces clickwrap ToS acceptance on signup", () => {
    const parsed = signupSchema.parse(validSignup);
    expect(parsed.email).toBe("alice@example.com");

    expect(
      signupSchema.safeParse({
        ...validSignup,
        signup_verification_token: undefined,
      }).success,
    ).toBe(false);

    expect(
      signupSchema.safeParse({ ...validSignup, tos_accepted: false }).success,
    ).toBe(false);

    expect(
      signupSchema.safeParse({
        ...validSignup,
        kdf_salt: encodeBase64Url(new Uint8Array(15)),
      }).success,
    ).toBe(false);
  });

  it("validates login and recoveryComplete payload lengths", () => {
    expect(
      loginSchema.safeParse({
        email: "alice@example.com",
        auth_verifier: validSignup.auth_verifier,
      }).success,
    ).toBe(true);

    expect(
      recoveryCompleteSchema.safeParse({
        challenge_id: "550e8400-e29b-41d4-a716-446655440000",
        recovery_proof: encodeBase64Url(new Uint8Array(32).fill(9)),
        kdf_salt: validSignup.kdf_salt,
        auth_verifier: validSignup.auth_verifier,
        encrypted_private_key: validSignup.encrypted_private_key,
      }).success,
    ).toBe(true);

    expect(
      recoveryCompleteSchema.safeParse({
        challenge_id: "not-a-uuid",
        recovery_proof: encodeBase64Url(new Uint8Array(31)),
        kdf_salt: validSignup.kdf_salt,
        auth_verifier: validSignup.auth_verifier,
        encrypted_private_key: validSignup.encrypted_private_key,
      }).success,
    ).toBe(false);
  });
});
