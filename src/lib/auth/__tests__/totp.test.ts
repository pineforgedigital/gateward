import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildTotpOtpAuthUri,
  computeTotpCode,
  decodeBase32,
  decryptTotpSecret,
  encodeBase32,
  encryptTotpSecret,
  generateTotpBackupCodes,
  generateTotpSecret,
  hashTotpBackupCode,
  normalizeTotpBackupCode,
  TOTP_BACKUP_CODE_COUNT,
  verifyTotpBackupCodeHash,
  verifyTotpCode,
} from "@/lib/auth/totp";

// RFC 6238 Appendix B SHA-1 test seed ("12345678901234567890")
const RFC6238_SHA1_SECRET_BASE32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("RFC 6238 TOTP Authenticator App MFA", () => {
  it("matches RFC 6238 SHA-1 6-digit test vectors and Base32 round-trip", () => {
    const raw = decodeBase32(RFC6238_SHA1_SECRET_BASE32);
    expect(Buffer.from(raw).toString("utf8")).toBe("12345678901234567890");
    expect(encodeBase32(raw)).toBe(RFC6238_SHA1_SECRET_BASE32);

    // T = 59s -> step 1 (RFC 6238 8-digit: 94287082 -> 6-digit: 287082)
    expect(computeTotpCode(RFC6238_SHA1_SECRET_BASE32, 1)).toBe("287082");
    // T = 1111111109s -> step 37037036 (8-digit: 07081804 -> 6-digit: 081804)
    expect(computeTotpCode(RFC6238_SHA1_SECRET_BASE32, 37037036)).toBe(
      "081804",
    );
    // T = 1234567890s -> step 41152263 (8-digit: 89005924 -> 6-digit: 005924)
    expect(computeTotpCode(RFC6238_SHA1_SECRET_BASE32, 41152263)).toBe(
      "005924",
    );
  });

  it("verifies enrollment URIs, ±1 step clock skew, and enforces monotonic replay protection", () => {
    const secret = generateTotpSecret();
    expect(secret.length).toBe(32);

    const uri = buildTotpOtpAuthUri({
      accountName: "alice@example.com",
      secret,
    });
    expect(uri).toContain("otpauth://totp/Gateward:alice%40example.com?");
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain("issuer=Gateward");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");

    const nowMs = 1_700_000_000_000;
    const currentStep = Math.floor(nowMs / 1000 / 30);
    const currentCode = computeTotpCode(secret, currentStep);
    const prevCode = computeTotpCode(secret, currentStep - 1);
    const oldCode = computeTotpCode(secret, currentStep - 3);

    const ok = verifyTotpCode({
      secretBase32: secret,
      code: currentCode,
      nowMs,
      lastUsedStep: null,
    });
    expect(ok).toEqual({ valid: true, matchedStep: currentStep });

    // Replaying the exact same step or an earlier step must be rejected
    const replaySame = verifyTotpCode({
      secretBase32: secret,
      code: currentCode,
      nowMs,
      lastUsedStep: currentStep,
    });
    expect(replaySame).toEqual({ valid: false, reason: "replayed" });

    const replayOlder = verifyTotpCode({
      secretBase32: secret,
      code: prevCode,
      nowMs,
      lastUsedStep: currentStep,
    });
    expect(replayOlder).toEqual({ valid: false, reason: "replayed" });

    // Out-of-window code is rejected as invalid
    expect(
      verifyTotpCode({
        secretBase32: secret,
        code: oldCode,
        nowMs,
        lastUsedStep: null,
      }),
    ).toEqual({ valid: false, reason: "invalid" });
  });

  it("encrypts TOTP secrets at rest with userId AAD binding and supports dual-key rotation", async () => {
    const userId = "550e8400-e29b-41d4-a716-446655440000";
    const otherUserId = "660e8400-e29b-41d4-a716-446655440000";
    const secret = generateTotpSecret();
    const envV1 = {
      NODE_ENV: "production",
      WEBHOOK_SECRET_ENCRYPTION_KEY: "a".repeat(64),
    };
    const envV2 = {
      NODE_ENV: "production",
      WEBHOOK_SECRET_ENCRYPTION_KEY: "b".repeat(64),
      WEBHOOK_SECRET_ENCRYPTION_KEY_PREVIOUS: "a".repeat(64),
    };

    const ct = await encryptTotpSecret(userId, secret, envV1);
    expect(await decryptTotpSecret(userId, ct, envV1)).toBe(secret);

    // Cross-user AAD mismatch must fail
    await expect(decryptTotpSecret(otherUserId, ct, envV1)).rejects.toThrow();

    // Key rotation: decrypts with *_PREVIOUS fallback
    expect(await decryptTotpSecret(userId, ct, envV2)).toBe(secret);

    // Fails closed in production when no key is configured
    await expect(
      encryptTotpSecret(userId, secret, { NODE_ENV: "production" }),
    ).rejects.toThrow(/must be set in production/i);
  });

  it("generates high-entropy single-use backup codes bound to userId hashes", () => {
    const userA = "550e8400-e29b-41d4-a716-446655440000";
    const userB = "660e8400-e29b-41d4-a716-446655440000";
    const codes = generateTotpBackupCodes();

    expect(codes).toHaveLength(TOTP_BACKUP_CODE_COUNT);
    expect(new Set(codes).size).toBe(TOTP_BACKUP_CODE_COUNT);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    }

    const sample = codes[0]!;
    const normalized = normalizeTotpBackupCode(` ${sample.toLowerCase()} `);
    expect(normalized).toBe(sample.replace("-", ""));

    const hashA = hashTotpBackupCode(userA, normalized!);
    const hashB = hashTotpBackupCode(userB, normalized!);
    expect(verifyTotpBackupCodeHash(hashA, hashA)).toBe(true);
    expect(verifyTotpBackupCodeHash(hashA, hashB)).toBe(false);
  });

  it("preserves operator passkey-only step-up enforcement and API key revocation on MFA changes", () => {
    const stepUpSrc = readFileSync(
      resolve(process.cwd(), "src/lib/operator/step-up.ts"),
      "utf8",
    );
    expect(stepUpSrc).toContain("PASSKEY_REQUIRED");
    expect(stepUpSrc).not.toContain("user_totp_mfa");
    expect(stepUpSrc).not.toContain("verifyTotpCode");

    const disableSrc = readFileSync(
      resolve(process.cwd(), "src/app/api/account/mfa/totp/disable/route.ts"),
      "utf8",
    );
    expect(disableSrc).toContain("UPDATE api_keys");
    expect(disableSrc).toContain("revoked_at = NOW()");

    const verifySrc = readFileSync(
      resolve(process.cwd(), "src/app/api/account/mfa/totp/verify/route.ts"),
      "utf8",
    );
    expect(verifySrc).toContain("UPDATE api_keys");
    expect(verifySrc).toContain("revoked_at = NOW()");

    const loginFormSrc = readFileSync(
      resolve(process.cwd(), "src/components/auth/LoginForm.tsx"),
      "utf8",
    );
    expect(loginFormSrc).not.toContain("localStorage");
    expect(loginFormSrc).not.toContain("sessionStorage");

    const totpCardSrc = readFileSync(
      resolve(process.cwd(), "src/components/settings/TotpMfaCard.tsx"),
      "utf8",
    );
    expect(totpCardSrc).not.toContain("localStorage");
    expect(totpCardSrc).not.toContain("sessionStorage");
  });
});
