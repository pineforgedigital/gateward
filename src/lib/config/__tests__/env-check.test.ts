import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  assertProductionEnv,
  isLocalLoopbackOrigin,
  shouldEnforceProductionBootCheck,
  validateProductionEnv,
} from "@/lib/config/env-check";
import { resolveDatabaseSslConfig } from "@/lib/db";
import { resolveSmtpConfig } from "@/lib/email/mailer";

function generateEd25519Pair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privatePkcs8B64u = (
    privateKey.export({ format: "der", type: "pkcs8" }) as Buffer
  ).toString("base64url");
  const publicSpkiB64u = (
    publicKey.export({ format: "der", type: "spki" }) as Buffer
  ).toString("base64url");
  const publicSpkiBuf = publicKey.export({ format: "der", type: "spki" }) as Buffer;
  const publicRawB64u = publicSpkiBuf
    .subarray(publicSpkiBuf.byteLength - 32)
    .toString("base64url");
  return { privatePkcs8B64u, publicSpkiB64u, publicRawB64u };
}

function buildValidProdEnv(): Record<string, string | undefined> {
  const keys = generateEd25519Pair();
  return {
    NODE_ENV: "production",
    NEXT_PUBLIC_APP_URL: "https://gateward.dev",
    DATABASE_URL:
      "postgresql://postgres.projref:StrongProdDbPass123!@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require&uselibpqcompat=true",
    S3_ENDPOINT: "https://acct123.r2.cloudflarestorage.com",
    S3_PUBLIC_ENDPOINT: "https://acct123.r2.cloudflarestorage.com",
    S3_REGION: "auto",
    S3_BUCKET: "gateward-prod-transfers",
    S3_ACCESS_KEY_ID: "r2_prod_access_key_123456",
    S3_SECRET_ACCESS_KEY: "r2_prod_secret_key_abcdefghijklmnopqrstuvwxyz",
    S3_FORCE_PATH_STYLE: "false",
    IP_HASH_PEPPER: "a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff",
    CRON_SECRET: "f0e1d2c3b4a5968778695a4b3c2d1e0f00112233445566778899aabbccddeeff",
    WEBHOOK_SECRET_ENCRYPTION_KEY:
      "11223344556677889900aabbccddeeff99887766554433221100ffeeddccbbaa",
    BYOS_CREDENTIAL_ENCRYPTION_KEY:
      "99887766554433221100ffeeddccbbaa0123456789abcdef0123456789abcdef",
    TOTP_SECRET_ENCRYPTION_KEY:
      "2468ace013579bdf2468ace013579bdf0123456789abcdef0123456789abcdef",
    POW_HMAC_SECRET:
      "0f1e2d3c4b5a69788796a5b4c3d2e1f0fedcba9876543210fedcba9876543210",
    RECEIPT_SIGNING_PRIVATE_KEY: keys.privatePkcs8B64u,
    POW_DIFFICULTY_BITS: "16",
    SMTP_HOST: "smtp.resend.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
    SMTP_USER: "resend",
    SMTP_PASS: "re_domain_scoped_sending_key_12345",
    SMTP_FROM: "Gateward <noreply@gateward.dev>",
    ENABLE_DEV_BILLING_SIMULATOR: "false",
    ALLOW_DEV_LOOPBACK_WEBHOOKS: "false",
    ALLOW_DEV_LOOPBACK_STORAGE: "false",
    ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE: "false",
    STRIPE_SECRET_KEY: "sk_live_example_1234567890",
    STRIPE_PRICE_PRO: "price_live_pro",
    STRIPE_PRICE_TEAM: "price_live_team",
    STRIPE_WEBHOOK_SECRET: "whsec_live_1234567890",
    OPERATOR_EMAILS: "contact@gateward.dev",
  };
}

describe("Production environment validator & SSL/SMTP helpers", () => {
  it("passes cleanly with a complete valid production configuration", () => {
    const env = buildValidProdEnv();
    const res = validateProductionEnv(env);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(() => assertProductionEnv(env)).not.toThrow();
  });

  it("rejects HTTP or loopback NEXT_PUBLIC_APP_URL and dev override flags", () => {
    const env = buildValidProdEnv();
    env.NEXT_PUBLIC_APP_URL = "http://gateward.dev";
    env.ENABLE_DEV_BILLING_SIMULATOR = "true";
    env.ALLOW_DEV_LOOPBACK_WEBHOOKS = "true";
    env.ALLOW_DEV_LOOPBACK_STORAGE = "true";
    env.ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE = "true";

    const res = validateProductionEnv(env);
    expect(res.ok).toBe(false);
    const codes = res.errors.map((e) => e.code);
    expect(codes).toContain("APP_URL_NOT_HTTPS");
    expect(codes.filter((c) => c === "DEV_FLAG_ENABLED")).toHaveLength(4);
  });

  it("rejects missing, placeholder, dev-default, weak, and reused secrets without echoing raw values", () => {
    const env = buildValidProdEnv();
    env.IP_HASH_PEPPER = "replace-with-32-byte-random-hex";
    env.CRON_SECRET = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    env.POW_HMAC_SECRET = "short";
    env.BYOS_CREDENTIAL_ENCRYPTION_KEY = env.WEBHOOK_SECRET_ENCRYPTION_KEY;
    env.S3_ACCESS_KEY_ID = "gateward_minio";
    env.S3_SECRET_ACCESS_KEY = "gateward_minio_dev_password";
    env.DATABASE_URL = "postgresql://gateward:gateward_dev_password@db.example.com:5432/gateward?sslmode=require";

    const res = validateProductionEnv(env);
    expect(res.ok).toBe(false);
    const codes = res.errors.map((e) => e.code);
    expect(codes).toContain("SECRET_WEAK");
    expect(codes).toContain("SECRET_REUSED");
    expect(codes).toContain("S3_DEV_CREDENTIALS");
    expect(codes).toContain("DATABASE_URL_DEV_PASSWORD");

    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain(env.WEBHOOK_SECRET_ENCRYPTION_KEY!);
    expect(serialized).not.toContain("gateward_minio_dev_password");
  });

  it("warns on Supabase transaction pooler port 6543 and passes cleanly on session mode port 5432", () => {
    const env = buildValidProdEnv();
    env.DATABASE_URL =
      "postgresql://postgres.projref:StrongPass@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require";
    const res = validateProductionEnv(env);
    expect(res.ok).toBe(true);
    expect(res.warnings.map((w) => w.code)).toContain("SUPABASE_TRANSACTION_POOLER");
  });

  it("validates Ed25519 PKCS#8 private key and optional RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS", () => {
    const oldKeys = generateEd25519Pair();
    const env = buildValidProdEnv();
    env.RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS = `${oldKeys.publicSpkiB64u},${oldKeys.publicRawB64u}`;
    expect(validateProductionEnv(env).ok).toBe(true);

    env.RECEIPT_SIGNING_PRIVATE_KEY = "not-a-valid-key";
    env.RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS = "bad-public-key";
    const bad = validateProductionEnv(env);
    expect(bad.ok).toBe(false);
    expect(bad.errors.map((e) => e.code)).toContain("RECEIPT_KEY_INVALID");
    expect(bad.errors.map((e) => e.code)).toContain("RECEIPT_PREVIOUS_KEY_INVALID");
  });

  it("rejects SMTP TLS mismatches and disabled PoW in production", () => {
    const env = buildValidProdEnv();
    env.SMTP_PORT = "465";
    env.SMTP_SECURE = "false";
    env.POW_DIFFICULTY_BITS = "0";
    const res = validateProductionEnv(env);
    expect(res.ok).toBe(false);
    expect(res.errors.map((e) => e.code)).toContain("SMTP_TLS_MISMATCH");
    expect(res.errors.map((e) => e.code)).toContain("POW_DISABLED");
  });

  it("enforces boot check only for non-build, non-loopback production runs unless forced", () => {
    expect(isLocalLoopbackOrigin("http://localhost:3000")).toBe(true);
    expect(isLocalLoopbackOrigin("http://127.0.0.1:3001")).toBe(true);
    expect(isLocalLoopbackOrigin("https://gateward.dev")).toBe(false);

    expect(shouldEnforceProductionBootCheck({ NODE_ENV: "development" })).toBe(false);
    expect(
      shouldEnforceProductionBootCheck({
        NODE_ENV: "production",
        NEXT_PHASE: "phase-production-build",
        NEXT_PUBLIC_APP_URL: "https://gateward.dev",
      }),
    ).toBe(false);
    expect(
      shouldEnforceProductionBootCheck({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      }),
    ).toBe(true);
    expect(
      shouldEnforceProductionBootCheck({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
        ALLOW_LOCAL_PROD_AUDIT: "true",
      }),
    ).toBe(false);
    expect(
      shouldEnforceProductionBootCheck({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
        ALLOW_LOCAL_PROD_AUDIT: "true",
        GATEWARD_STRICT_ENV_CHECK: "true",
      }),
    ).toBe(true);
    expect(
      shouldEnforceProductionBootCheck({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://gateward.dev",
      }),
    ).toBe(true);
  });

  it("resolves Postgres SSL CA certs and Resend SMTP TLS defaults cleanly", () => {
    const pem = "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----";
    expect(resolveDatabaseSslConfig({})).toBeUndefined();
    expect(resolveDatabaseSslConfig({ DATABASE_SSL_CA: pem })).toEqual({
      ca: pem,
      rejectUnauthorized: true,
    });
    const b64Pem = Buffer.from(pem, "utf8").toString("base64");
    expect(resolveDatabaseSslConfig({ DATABASE_SSL_CA: b64Pem })).toEqual({
      ca: pem,
      rejectUnauthorized: true,
    });

    expect(
      resolveSmtpConfig({
        SMTP_HOST: "smtp.resend.com",
        SMTP_PORT: "465",
        SMTP_SECURE: "true",
      }),
    ).toMatchObject({ host: "smtp.resend.com", port: 465, secure: true, requireTLS: false });

    expect(
      resolveSmtpConfig({
        SMTP_HOST: "smtp.resend.com",
        SMTP_PORT: "587",
        SMTP_SECURE: "false",
      }),
    ).toMatchObject({ host: "smtp.resend.com", port: 587, secure: false, requireTLS: true });

    expect(
      resolveSmtpConfig({
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: "1025",
        SMTP_SECURE: "false",
      }),
    ).toMatchObject({ host: "127.0.0.1", port: 1025, secure: false, requireTLS: false });
  });

  it("accepts RESEND_API_KEY with EMAIL_FROM (or SMTP_FROM) without SMTP_* config and rejects invalid Resend config", () => {
    const withEmailFrom = buildValidProdEnv();
    delete withEmailFrom.SMTP_HOST;
    delete withEmailFrom.SMTP_PORT;
    delete withEmailFrom.SMTP_SECURE;
    delete withEmailFrom.SMTP_USER;
    delete withEmailFrom.SMTP_PASS;
    delete withEmailFrom.SMTP_FROM;
    withEmailFrom.RESEND_API_KEY = "re_live_example_key_12345";
    withEmailFrom.EMAIL_FROM = "Gateward <noreply@gateward.dev>";

    const resEmailFrom = validateProductionEnv(withEmailFrom);
    expect(resEmailFrom.ok).toBe(true);
    expect(resEmailFrom.errors).toEqual([]);
    expect(resEmailFrom.warnings).toEqual([]);

    const withSmtpFromFallback = buildValidProdEnv();
    delete withSmtpFromFallback.SMTP_HOST;
    delete withSmtpFromFallback.SMTP_PORT;
    delete withSmtpFromFallback.SMTP_SECURE;
    delete withSmtpFromFallback.SMTP_USER;
    delete withSmtpFromFallback.SMTP_PASS;
    withSmtpFromFallback.RESEND_API_KEY = "re_live_example_key_12345";

    const resFallback = validateProductionEnv(withSmtpFromFallback);
    expect(resFallback.ok).toBe(true);
    expect(resFallback.errors).toEqual([]);

    const invalidResend = buildValidProdEnv();
    delete invalidResend.SMTP_HOST;
    delete invalidResend.SMTP_PORT;
    delete invalidResend.SMTP_SECURE;
    delete invalidResend.SMTP_FROM;
    invalidResend.RESEND_API_KEY = "replace-with-key";
    invalidResend.EMAIL_FROM = "not-an-email";

    const badRes = validateProductionEnv(invalidResend);
    expect(badRes.ok).toBe(false);
    const badCodes = badRes.errors.map((e) => e.code);
    expect(badCodes).toContain("RESEND_API_KEY_INVALID");
    expect(badCodes).toContain("EMAIL_FROM_INVALID");
    expect(JSON.stringify(badRes)).not.toContain("replace-with-key");
  });

  it("validates TOTP_SECRET_ENCRYPTION_KEY fallback/entropy/reuse and SENTINEL_ALERT_WEBHOOK_SECRET", () => {
    const envFallback = buildValidProdEnv();
    delete envFallback.TOTP_SECRET_ENCRYPTION_KEY;
    const fallbackRes = validateProductionEnv(envFallback);
    expect(fallbackRes.ok).toBe(true);
    expect(fallbackRes.warnings.map((w) => w.code)).toContain("TOTP_KEY_FALLBACK");

    const envBad = buildValidProdEnv();
    envBad.TOTP_SECRET_ENCRYPTION_KEY = envBad.WEBHOOK_SECRET_ENCRYPTION_KEY;
    envBad.TOTP_SECRET_ENCRYPTION_KEY_PREVIOUS = "short";
    envBad.SENTINEL_ALERT_WEBHOOK_URL = "https://hooks.example.com/sentinel";
    envBad.SENTINEL_ALERT_WEBHOOK_SECRET = "short-weak";
    const badRes = validateProductionEnv(envBad);
    expect(badRes.ok).toBe(false);
    const codes = badRes.errors.map((e) => e.code);
    expect(codes).toContain("SECRET_REUSED");
    expect(codes).toContain("ROTATION_KEY_WEAK");
    expect(codes).toContain("SENTINEL_WEBHOOK_SECRET_WEAK");
  });

  it("rejects DATABASE_SSL_REJECT_UNAUTHORIZED=false in production", () => {
    const envInsecureDb = buildValidProdEnv();
    envInsecureDb.DATABASE_SSL_REJECT_UNAUTHORIZED = "false";
    const res = validateProductionEnv(envInsecureDb);
    expect(res.ok).toBe(false);
    expect(res.errors.map((e) => e.code)).toContain("DATABASE_SSL_DISABLED");
  });
});
