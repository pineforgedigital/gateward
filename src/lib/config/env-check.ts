import { createPrivateKey, createPublicKey } from "node:crypto";
import {
  isDevLoopbackWebhooksAllowed,
  validateWebhookUrlSyntax,
} from "@/lib/security/ssrf";

export interface EnvCheckIssue {
  readonly code: string;
  readonly field: string;
  readonly message: string;
}

export interface EnvCheckResult {
  readonly ok: boolean;
  readonly errors: readonly EnvCheckIssue[];
  readonly warnings: readonly EnvCheckIssue[];
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const KNOWN_DEV_PASSWORDS = new Set([
  "gateward_dev_password",
  "gateward_minio",
  "gateward_minio_dev_password",
  "ci_dummy_password",
  "password",
  "changeme",
  "secret",
]);

const KNOWN_DEV_SECRET_PREFIXES = [
  "replace-with-",
  "gateward-dev",
  "gateward-local-dev",
  "e2e-dev-",
  "ci-dummy-",
];

const DEV_OVERRIDE_FLAGS = [
  "ENABLE_DEV_BILLING_SIMULATOR",
  "ALLOW_DEV_LOOPBACK_WEBHOOKS",
  "ALLOW_DEV_LOOPBACK_STORAGE",
  "ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE",
] as const;

const DOMAIN_SEPARATED_SECRETS = [
  "IP_HASH_PEPPER",
  "CRON_SECRET",
  "WEBHOOK_SECRET_ENCRYPTION_KEY",
  "BYOS_CREDENTIAL_ENCRYPTION_KEY",
  "POW_HMAC_SECRET",
] as const;

function trimmed(
  env: Record<string, string | undefined>,
  key: string,
): string {
  return env[key]?.trim() ?? "";
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    LOOPBACK_HOSTS.has(normalized) ||
    normalized === "0.0.0.0" ||
    normalized.startsWith("127.") ||
    normalized.endsWith(".localhost")
  );
}

/**
 * Returns `true` when `rawUrl` parses cleanly and points to a local loopback host
 * (`localhost`, `127.x.x.x`, `::1`, or `*.localhost`).
 */
export function isLocalLoopbackOrigin(rawUrl: string | undefined): boolean {
  const val = rawUrl?.trim();
  if (!val) return false;
  try {
    const parsed = new URL(val);
    return isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

function isLowEntropySecret(secret: string): boolean {
  if (secret.length < 32) {
    return true;
  }
  const lower = secret.toLowerCase();
  if (KNOWN_DEV_PASSWORDS.has(lower)) {
    return true;
  }
  if (KNOWN_DEV_SECRET_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  const uniqueChars = new Set(secret);
  if (uniqueChars.size < 6) {
    return true;
  }
  // Reject trivial repeating patterns such as "abababab..." or "01230123..."
  const half = Math.floor(secret.length / 2);
  if (secret.slice(0, half) === secret.slice(half, half * 2)) {
    return true;
  }
  return false;
}

function decodeStrictBase64Url(raw: string): Buffer | null {
  if (!raw || !/^[A-Za-z0-9_-]+={0,2}$/.test(raw)) {
    return null;
  }
  try {
    const buf = Buffer.from(raw, "base64url");
    return buf.byteLength > 0 ? buf : null;
  } catch {
    return null;
  }
}

function isValidEd25519PublicKeyB64u(raw: string): boolean {
  const bytes = decodeStrictBase64Url(raw);
  if (!bytes) return false;
  try {
    const spkiDer =
      bytes.byteLength === 32
        ? Buffer.concat([ED25519_SPKI_PREFIX, bytes])
        : bytes;
    const keyObj = createPublicKey({
      key: spkiDer,
      format: "der",
      type: "spki",
    });
    return keyObj.asymmetricKeyType === "ed25519";
  } catch {
    return false;
  }
}

/**
 * Validates all production security, storage, database, email, cryptography, and
 * operational environment invariants without echoing secret values in diagnostics.
 */
export function validateProductionEnv(
  env: Record<string, string | undefined> = process.env,
): EnvCheckResult {
  const errors: EnvCheckIssue[] = [];
  const warnings: EnvCheckIssue[] = [];

  const pushError = (code: string, field: string, message: string) => {
    errors.push({ code, field, message });
  };
  const pushWarning = (code: string, field: string, message: string) => {
    warnings.push({ code, field, message });
  };

  // 1. App Origin (NEXT_PUBLIC_APP_URL / optional APP_ORIGIN)
  const appUrlRaw = trimmed(env, "NEXT_PUBLIC_APP_URL");
  const altOriginRaw = trimmed(env, "APP_ORIGIN");
  if (!appUrlRaw) {
    pushError(
      "APP_URL_MISSING",
      "NEXT_PUBLIC_APP_URL",
      "NEXT_PUBLIC_APP_URL must be set to your canonical https:// origin in production.",
    );
  } else {
    try {
      const parsed = new URL(appUrlRaw);
      if (parsed.protocol !== "https:") {
        pushError(
          "APP_URL_NOT_HTTPS",
          "NEXT_PUBLIC_APP_URL",
          "NEXT_PUBLIC_APP_URL must use https:// in production.",
        );
      }
      if (isLoopbackHost(parsed.hostname)) {
        pushError(
          "APP_URL_LOOPBACK",
          "NEXT_PUBLIC_APP_URL",
          "NEXT_PUBLIC_APP_URL must not point to localhost or a loopback IP in production.",
        );
      }
    } catch {
      pushError(
        "APP_URL_INVALID",
        "NEXT_PUBLIC_APP_URL",
        "NEXT_PUBLIC_APP_URL must be a valid URL.",
      );
    }
  }

  if (altOriginRaw) {
    try {
      const parsedAlt = new URL(altOriginRaw);
      if (parsedAlt.protocol !== "https:" || isLoopbackHost(parsedAlt.hostname)) {
        pushError(
          "APP_ORIGIN_INVALID",
          "APP_ORIGIN",
          "APP_ORIGIN must be a non-loopback https:// URL when specified.",
        );
      }
    } catch {
      pushError(
        "APP_ORIGIN_INVALID",
        "APP_ORIGIN",
        "APP_ORIGIN must be a valid URL when specified.",
      );
    }
  }

  // 2. Database (PostgreSQL / Supabase Shared Pooler Session Mode)
  if (
    trimmed(env, "DATABASE_SSL_REJECT_UNAUTHORIZED").toLowerCase() === "false"
  ) {
    pushError(
      "DATABASE_SSL_DISABLED",
      "DATABASE_SSL_REJECT_UNAUTHORIZED",
      "DATABASE_SSL_REJECT_UNAUTHORIZED=false disables PostgreSQL TLS certificate verification and is forbidden in production.",
    );
  }
  const dbUrlRaw = trimmed(env, "DATABASE_URL");
  if (!dbUrlRaw) {
    pushError(
      "DATABASE_URL_MISSING",
      "DATABASE_URL",
      "DATABASE_URL is required in production.",
    );
  } else {
    try {
      const dbUrl = new URL(dbUrlRaw);
      if (dbUrl.protocol !== "postgres:" && dbUrl.protocol !== "postgresql:") {
        pushError(
          "DATABASE_URL_SCHEME",
          "DATABASE_URL",
          "DATABASE_URL must use the postgres:// or postgresql:// scheme.",
        );
      }
      if (isLoopbackHost(dbUrl.hostname)) {
        pushError(
          "DATABASE_URL_LOOPBACK",
          "DATABASE_URL",
          "DATABASE_URL must not point to localhost/loopback in production.",
        );
      }
      if (KNOWN_DEV_PASSWORDS.has(decodeURIComponent(dbUrl.password || "").toLowerCase())) {
        pushError(
          "DATABASE_URL_DEV_PASSWORD",
          "DATABASE_URL",
          "DATABASE_URL must not use a local dev or dummy password in production.",
        );
      }
      const hostLower = dbUrl.hostname.toLowerCase();
      if (hostLower.endsWith(".pooler.supabase.com") && dbUrl.port === "6543") {
        pushWarning(
          "SUPABASE_TRANSACTION_POOLER",
          "DATABASE_URL",
          "Supabase pooler URL uses transaction mode port 6543; switch to Shared Pooler Session Mode (port 5432) for pg_advisory_xact_lock rate limits and migrations.",
        );
      }
      const sslMode = dbUrl.searchParams.get("sslmode")?.toLowerCase();
      const hasCa = Boolean(trimmed(env, "DATABASE_SSL_CA"));
      if (!sslMode && !hasCa) {
        pushWarning(
          "DATABASE_TLS_UNSPECIFIED",
          "DATABASE_URL",
          "DATABASE_URL does not specify sslmode and DATABASE_SSL_CA is unset; enable TLS (e.g. ?sslmode=require&uselibpqcompat=true or DATABASE_SSL_CA).",
        );
      }
    } catch {
      pushError(
        "DATABASE_URL_INVALID",
        "DATABASE_URL",
        "DATABASE_URL must be a valid PostgreSQL connection string.",
      );
    }
  }

  // 3. Object Storage (Cloudflare R2 / S3)
  const s3Endpoint = trimmed(env, "S3_ENDPOINT");
  const s3PublicEndpoint = trimmed(env, "S3_PUBLIC_ENDPOINT") || s3Endpoint;
  const s3Region = trimmed(env, "S3_REGION");
  const s3Bucket = trimmed(env, "S3_BUCKET");
  const s3AccessKeyId = trimmed(env, "S3_ACCESS_KEY_ID");
  const s3SecretAccessKey = trimmed(env, "S3_SECRET_ACCESS_KEY");
  const s3ForcePathStyle = trimmed(env, "S3_FORCE_PATH_STYLE").toLowerCase();

  for (const [field, val] of [
    ["S3_ENDPOINT", s3Endpoint],
    ["S3_PUBLIC_ENDPOINT", trimmed(env, "S3_PUBLIC_ENDPOINT")],
    ["S3_REGION", s3Region],
    ["S3_BUCKET", s3Bucket],
    ["S3_ACCESS_KEY_ID", s3AccessKeyId],
    ["S3_SECRET_ACCESS_KEY", s3SecretAccessKey],
  ] as const) {
    if (!val) {
      pushError(
        "S3_CONFIG_MISSING",
        field,
        `${field} is required in production.`,
      );
    }
  }

  for (const [field, rawEndpoint] of [
    ["S3_ENDPOINT", s3Endpoint],
    ["S3_PUBLIC_ENDPOINT", s3PublicEndpoint],
  ] as const) {
    if (!rawEndpoint) continue;
    try {
      const parsed = new URL(rawEndpoint);
      if (parsed.protocol !== "https:") {
        pushError(
          "S3_ENDPOINT_NOT_HTTPS",
          field,
          `${field} must use https:// in production.`,
        );
      }
      if (isLoopbackHost(parsed.hostname)) {
        pushError(
          "S3_ENDPOINT_LOOPBACK",
          field,
          `${field} must not point to localhost/MinIO loopback in production.`,
        );
      }
    } catch {
      pushError("S3_ENDPOINT_INVALID", field, `${field} must be a valid URL.`);
    }
  }

  if (
    s3AccessKeyId &&
    KNOWN_DEV_PASSWORDS.has(s3AccessKeyId.toLowerCase())
  ) {
    pushError(
      "S3_DEV_CREDENTIALS",
      "S3_ACCESS_KEY_ID",
      "S3_ACCESS_KEY_ID must not use local MinIO dev defaults in production.",
    );
  }
  if (
    s3SecretAccessKey &&
    KNOWN_DEV_PASSWORDS.has(s3SecretAccessKey.toLowerCase())
  ) {
    pushError(
      "S3_DEV_CREDENTIALS",
      "S3_SECRET_ACCESS_KEY",
      "S3_SECRET_ACCESS_KEY must not use local MinIO dev defaults in production.",
    );
  }

  if (s3Endpoint.toLowerCase().includes(".r2.cloudflarestorage.com")) {
    if (s3ForcePathStyle === "true") {
      pushWarning(
        "R2_FORCE_PATH_STYLE",
        "S3_FORCE_PATH_STYLE",
        "S3_FORCE_PATH_STYLE should be 'false' for Cloudflare R2 in production.",
      );
    }
    if (s3Region && s3Region !== "auto") {
      pushWarning(
        "R2_REGION_RECOMMENDATION",
        "S3_REGION",
        "S3_REGION is typically 'auto' for Cloudflare R2.",
      );
    }
  }

  // 4. Dev-Only Override Flags (must never be enabled in production)
  for (const flag of DEV_OVERRIDE_FLAGS) {
    if (trimmed(env, flag).toLowerCase() === "true") {
      pushError(
        "DEV_FLAG_ENABLED",
        flag,
        `${flag} must be 'false' or unset in production.`,
      );
    }
  }

  // 5. Domain-Separated Cryptographic Secrets
  const seenSecrets = new Map<string, string>();
  for (const field of DOMAIN_SEPARATED_SECRETS) {
    const val = trimmed(env, field);
    if (!val) {
      pushError(
        "SECRET_MISSING",
        field,
        `${field} must be set to a strong >=32-char secret in production.`,
      );
      continue;
    }
    if (isLowEntropySecret(val)) {
      pushError(
        "SECRET_WEAK",
        field,
        `${field} is too short, uses a placeholder/dev prefix, or lacks entropy (use at least 32 random chars / 64 hex chars).`,
      );
      continue;
    }
    const existingField = seenSecrets.get(val);
    if (existingField) {
      pushError(
        "SECRET_REUSED",
        field,
        `${field} must be distinct from ${existingField} to preserve cryptographic domain separation.`,
      );
    } else {
      seenSecrets.set(val, field);
    }
  }

  // 6. Ed25519 Receipt Signing Key & Optional Previous Public Keys
  const receiptPrivKey = trimmed(env, "RECEIPT_SIGNING_PRIVATE_KEY");
  if (!receiptPrivKey) {
    pushError(
      "RECEIPT_KEY_MISSING",
      "RECEIPT_SIGNING_PRIVATE_KEY",
      "RECEIPT_SIGNING_PRIVATE_KEY is required in production.",
    );
  } else if (receiptPrivKey.toLowerCase().startsWith("replace-with-")) {
    pushError(
      "RECEIPT_KEY_PLACEHOLDER",
      "RECEIPT_SIGNING_PRIVATE_KEY",
      "RECEIPT_SIGNING_PRIVATE_KEY must not be the .env.example placeholder.",
    );
  } else {
    const derBytes = decodeStrictBase64Url(receiptPrivKey);
    if (!derBytes) {
      pushError(
        "RECEIPT_KEY_INVALID",
        "RECEIPT_SIGNING_PRIVATE_KEY",
        "RECEIPT_SIGNING_PRIVATE_KEY must be a valid Base64URL-encoded PKCS#8 DER key.",
      );
    } else {
      try {
        const parsedKey = createPrivateKey({
          key: derBytes,
          format: "der",
          type: "pkcs8",
        });
        if (parsedKey.asymmetricKeyType !== "ed25519") {
          pushError(
            "RECEIPT_KEY_NOT_ED25519",
            "RECEIPT_SIGNING_PRIVATE_KEY",
            "RECEIPT_SIGNING_PRIVATE_KEY must be an Ed25519 PKCS#8 private key.",
          );
        }
      } catch {
        pushError(
          "RECEIPT_KEY_INVALID",
          "RECEIPT_SIGNING_PRIVATE_KEY",
          "RECEIPT_SIGNING_PRIVATE_KEY failed PKCS#8 Ed25519 parsing.",
        );
      }
    }
  }

  const prevReceiptKeysRaw = trimmed(env, "RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS");
  if (prevReceiptKeysRaw) {
    const entries = prevReceiptKeysRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const entry of entries) {
      if (!isValidEd25519PublicKeyB64u(entry)) {
        pushError(
          "RECEIPT_PREVIOUS_KEY_INVALID",
          "RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS",
          "Each entry in RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS must be a valid Base64URL raw (32-byte) or SPKI Ed25519 public key.",
        );
        break;
      }
    }
  }

  // Optional Envelope Rotation Fallbacks & Dedicated TOTP Encryption Key
  const cfEdgeSecret = trimmed(env, "CLOUDFLARE_SAAS_EDGE_SECRET");
  if (cfEdgeSecret) {
    if (isLowEntropySecret(cfEdgeSecret)) {
      pushError(
        "SECRET_WEAK",
        "CLOUDFLARE_SAAS_EDGE_SECRET",
        "CLOUDFLARE_SAAS_EDGE_SECRET is too short, uses a placeholder/dev prefix, or lacks entropy (use at least 32 random chars / 64 hex chars).",
      );
    } else {
      const existingField = seenSecrets.get(cfEdgeSecret);
      if (existingField) {
        pushError(
          "SECRET_REUSED",
          "CLOUDFLARE_SAAS_EDGE_SECRET",
          `CLOUDFLARE_SAAS_EDGE_SECRET must be distinct from ${existingField} to preserve cryptographic domain separation.`,
        );
      } else {
        seenSecrets.set(cfEdgeSecret, "CLOUDFLARE_SAAS_EDGE_SECRET");
      }
    }
  }

  const totpKey = trimmed(env, "TOTP_SECRET_ENCRYPTION_KEY");
  if (!totpKey) {
    pushWarning(
      "TOTP_KEY_FALLBACK",
      "TOTP_SECRET_ENCRYPTION_KEY",
      "TOTP_SECRET_ENCRYPTION_KEY is unset; TOTP secrets will fall back to WEBHOOK_SECRET_ENCRYPTION_KEY. Configure a dedicated >=32-char secret for cryptographic domain separation.",
    );
  } else if (isLowEntropySecret(totpKey)) {
    pushError(
      "SECRET_WEAK",
      "TOTP_SECRET_ENCRYPTION_KEY",
      "TOTP_SECRET_ENCRYPTION_KEY is too short, uses a placeholder/dev prefix, or lacks entropy (use at least 32 random chars / 64 hex chars).",
    );
  } else {
    const existingField = seenSecrets.get(totpKey);
    if (existingField) {
      pushError(
        "SECRET_REUSED",
        "TOTP_SECRET_ENCRYPTION_KEY",
        `TOTP_SECRET_ENCRYPTION_KEY must be distinct from ${existingField} to preserve cryptographic domain separation.`,
      );
    } else {
      seenSecrets.set(totpKey, "TOTP_SECRET_ENCRYPTION_KEY");
    }
  }

  for (const [prevField, primaryField] of [
    ["WEBHOOK_SECRET_ENCRYPTION_KEY_PREVIOUS", "WEBHOOK_SECRET_ENCRYPTION_KEY"],
    ["BYOS_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS", "BYOS_CREDENTIAL_ENCRYPTION_KEY"],
    ["TOTP_SECRET_ENCRYPTION_KEY_PREVIOUS", "TOTP_SECRET_ENCRYPTION_KEY"],
  ] as const) {
    const prevVal = trimmed(env, prevField);
    if (!prevVal) continue;
    if (isLowEntropySecret(prevVal)) {
      pushError(
        "ROTATION_KEY_WEAK",
        prevField,
        `${prevField} must be a valid >=32-char non-placeholder secret when set.`,
      );
    } else if (prevVal === trimmed(env, primaryField)) {
      pushWarning(
        "ROTATION_KEY_DUPLICATE",
        prevField,
        `${prevField} matches ${primaryField}; remove it once rotation re-encryption finishes.`,
      );
    }
  }

  // 7. Outgoing Email Delivery (Resend HTTPS API or SMTP relay)
  const resendApiKey = trimmed(env, "RESEND_API_KEY");
  const emailFrom = trimmed(env, "EMAIL_FROM");
  const smtpHost = trimmed(env, "SMTP_HOST");
  const smtpPortRaw = trimmed(env, "SMTP_PORT");
  const smtpSecureRaw = trimmed(env, "SMTP_SECURE").toLowerCase();
  const smtpUser = trimmed(env, "SMTP_USER");
  const smtpPass = trimmed(env, "SMTP_PASS");
  const smtpFrom = trimmed(env, "SMTP_FROM");

  if (resendApiKey) {
    if (
      resendApiKey.length < 8 ||
      /replace-with|changeme|placeholder/i.test(resendApiKey)
    ) {
      pushError(
        "RESEND_API_KEY_INVALID",
        "RESEND_API_KEY",
        "RESEND_API_KEY must be a valid Resend API key (not a placeholder) in production.",
      );
    }

    const resolvedFrom = emailFrom || smtpFrom;
    if (!resolvedFrom || !resolvedFrom.includes("@")) {
      pushError(
        "EMAIL_FROM_INVALID",
        "EMAIL_FROM",
        "EMAIL_FROM (or SMTP_FROM) must be set to a valid sender address (e.g., Gateward <noreply@gateward.dev>) when RESEND_API_KEY is configured.",
      );
    }
  } else {
    if (!smtpHost) {
      pushError(
        "SMTP_HOST_MISSING",
        "SMTP_HOST",
        "RESEND_API_KEY or SMTP_HOST must be configured in production (e.g., smtp.resend.com).",
      );
    } else if (isLoopbackHost(smtpHost)) {
      pushError(
        "SMTP_HOST_LOOPBACK",
        "SMTP_HOST",
        "SMTP_HOST must not point to localhost/Mailpit in production.",
      );
    }

    const smtpPort = smtpPortRaw ? Number.parseInt(smtpPortRaw, 10) : Number.NaN;
    if (!smtpPortRaw || !Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
      pushError(
        "SMTP_PORT_INVALID",
        "SMTP_PORT",
        "SMTP_PORT must be set to a valid TCP port (465 or 587) in production.",
      );
    } else {
      if (smtpPort === 465 && smtpSecureRaw !== "true") {
        pushError(
          "SMTP_TLS_MISMATCH",
          "SMTP_SECURE",
          "SMTP_SECURE must be 'true' when SMTP_PORT=465 (implicit TLS).",
        );
      }
      if (smtpPort === 587 && smtpSecureRaw === "true") {
        pushError(
          "SMTP_TLS_MISMATCH",
          "SMTP_SECURE",
          "SMTP_SECURE must be 'false' when SMTP_PORT=587 (STARTTLS).",
        );
      }
    }

    if (!smtpFrom || !smtpFrom.includes("@")) {
      pushError(
        "SMTP_FROM_INVALID",
        "SMTP_FROM",
        "SMTP_FROM must be set to a valid sender address (e.g., Gateward <noreply@gateward.dev>).",
      );
    }

    if (!smtpUser || !smtpPass) {
      pushWarning(
        "SMTP_AUTH_UNSET",
        "SMTP_USER",
        "SMTP_USER or SMTP_PASS is unset; verify your SMTP relay authenticates outbound mail.",
      );
    }
  }

  // 8. Proof-of-Work Difficulty
  const powRaw = trimmed(env, "POW_DIFFICULTY_BITS");
  if (powRaw) {
    if (!/^-?\d+$/.test(powRaw)) {
      pushError(
        "POW_DIFFICULTY_INVALID",
        "POW_DIFFICULTY_BITS",
        "POW_DIFFICULTY_BITS must be an integer between 12 and 24 in production.",
      );
    } else {
      const bits = Number.parseInt(powRaw, 10);
      if (bits === 0) {
        pushError(
          "POW_DISABLED",
          "POW_DIFFICULTY_BITS",
          "POW_DIFFICULTY_BITS=0 disables anti-abuse Proof-of-Work and is not allowed in production.",
        );
      } else if (bits < 12 || bits > 24) {
        pushError(
          "POW_DIFFICULTY_RANGE",
          "POW_DIFFICULTY_BITS",
          "POW_DIFFICULTY_BITS must be between 12 and 24 in production.",
        );
      } else if (bits < 16) {
        pushWarning(
          "POW_DIFFICULTY_LOW",
          "POW_DIFFICULTY_BITS",
          "POW_DIFFICULTY_BITS below 16 weakens anti-abuse protection; 16 is recommended in production.",
        );
      }
    }
  }

  // 9. Stripe Billing Readiness (advisory warnings so free-only or staged deploys don't hard-crash unless simulator is on)
  const stripeKey = trimmed(env, "STRIPE_SECRET_KEY");
  const stripePro = trimmed(env, "STRIPE_PRICE_PRO");
  const stripeTeam = trimmed(env, "STRIPE_PRICE_TEAM");
  const stripeWebhook = trimmed(env, "STRIPE_WEBHOOK_SECRET");
  if (!stripeKey || !stripePro || !stripeTeam || !stripeWebhook) {
    pushWarning(
      "STRIPE_INCOMPLETE",
      "STRIPE_SECRET_KEY",
      "Stripe billing env vars (STRIPE_SECRET_KEY, STRIPE_PRICE_PRO, STRIPE_PRICE_TEAM, STRIPE_WEBHOOK_SECRET) are incomplete; paid upgrades will fall back until configured.",
    );
  } else if (stripeKey.startsWith("sk_test_")) {
    pushWarning(
      "STRIPE_TEST_KEY",
      "STRIPE_SECRET_KEY",
      "STRIPE_SECRET_KEY starts with sk_test_; replace with a live sk_live_ key before public launch.",
    );
  }

  // 10. Operator Emails Format Check (optional allowlist)
  const operatorEmailsRaw = trimmed(env, "OPERATOR_EMAILS");
  if (operatorEmailsRaw) {
    const entries = operatorEmailsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const email of entries) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        pushError(
          "OPERATOR_EMAIL_INVALID",
          "OPERATOR_EMAILS",
          "OPERATOR_EMAILS contains an invalid email address entry.",
        );
        break;
      }
    }
  }

  // 11. Sentinel Outbound Webhook Check (optional)
  const sentinelWebhookUrl = trimmed(env, "SENTINEL_ALERT_WEBHOOK_URL");
  const sentinelWebhookSecret = trimmed(env, "SENTINEL_ALERT_WEBHOOK_SECRET");
  if (sentinelWebhookUrl) {
    const syntax = validateWebhookUrlSyntax(sentinelWebhookUrl, {
      allowDevLoopback: isDevLoopbackWebhooksAllowed(env),
      isProduction: true,
    });
    if (!syntax.ok) {
      pushError(
        "SENTINEL_WEBHOOK_URL_INVALID",
        "SENTINEL_ALERT_WEBHOOK_URL",
        syntax.error ??
          "SENTINEL_ALERT_WEBHOOK_URL must be a valid public HTTPS webhook URL.",
      );
    } else if (!sentinelWebhookSecret) {
      pushWarning(
        "SENTINEL_WEBHOOK_SECRET_MISSING",
        "SENTINEL_ALERT_WEBHOOK_SECRET",
        "SENTINEL_ALERT_WEBHOOK_SECRET is unset; Sentinel webhook alerts will not include HMAC signatures.",
      );
    }
  }
  if (sentinelWebhookSecret) {
    if (isLowEntropySecret(sentinelWebhookSecret)) {
      pushError(
        "SENTINEL_WEBHOOK_SECRET_WEAK",
        "SENTINEL_ALERT_WEBHOOK_SECRET",
        "SENTINEL_ALERT_WEBHOOK_SECRET is too short, uses a placeholder/dev prefix, or lacks entropy (use at least 32 random chars / 64 hex chars).",
      );
    } else {
      const existingField = seenSecrets.get(sentinelWebhookSecret);
      if (existingField) {
        pushError(
          "SECRET_REUSED",
          "SENTINEL_ALERT_WEBHOOK_SECRET",
          `SENTINEL_ALERT_WEBHOOK_SECRET must be distinct from ${existingField} to preserve cryptographic domain separation.`,
        );
      } else {
        seenSecrets.set(sentinelWebhookSecret, "SENTINEL_ALERT_WEBHOOK_SECRET");
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Determines whether boot-time fail-fast environment validation should run.
 * Skips non-production dev/test runs, `next build` phases, and explicit local
 * loopback `next start` test harnesses (`ALLOW_LOCAL_PROD_AUDIT=true`) unless `GATEWARD_STRICT_ENV_CHECK=true`.
 */
export function shouldEnforceProductionBootCheck(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.NODE_ENV !== "production") {
    return false;
  }
  if (env.NEXT_PHASE === "phase-production-build") {
    return false;
  }
  if (trimmed(env, "GATEWARD_STRICT_ENV_CHECK").toLowerCase() === "true") {
    return true;
  }
  if (
    trimmed(env, "ALLOW_LOCAL_PROD_AUDIT").toLowerCase() === "true" &&
    isLocalLoopbackOrigin(env.NEXT_PUBLIC_APP_URL)
  ) {
    return false;
  }
  return true;
}

/**
 * Throws an aggregated Error if production environment validation fails.
 */
export function assertProductionEnv(
  env: Record<string, string | undefined> = process.env,
): void {
  const result = validateProductionEnv(env);
  if (result.ok) {
    return;
  }
  const summary = result.errors
    .map((issue) => `[${issue.code}] ${issue.field}: ${issue.message}`)
    .join("; ");
  throw new Error(
    `Gateward production configuration check failed (${result.errors.length} error(s)): ${summary}`,
  );
}
