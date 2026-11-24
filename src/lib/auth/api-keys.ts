import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { encodeBase64Url } from "@/lib/crypto";

export const API_KEY_PREFIX = "gw_live_";
export const API_KEY_TOKEN_BYTES = 32;
export const MAX_ACTIVE_API_KEYS_PER_USER = 25;

export const API_KEY_SCOPES = [
  "transfers:write",
  "transfers:read",
  "dropboxes:manage",
  "audit:read",
  "orgs:manage",
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export interface GeneratedApiKey {
  readonly token: string;
  readonly keyPrefix: string;
  readonly keyHash: string;
}

export const apiKeyIdSchema = z.string().uuid();

export const createApiKeySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "API key name is required.")
    .max(80, "API key name must be 80 characters or fewer."),
  scopes: z
    .array(z.enum(API_KEY_SCOPES))
    .min(1, "Select at least one API scope.")
    .max(20)
    .transform((list) => Array.from(new Set(list))),
  organization_id: z.string().uuid().nullable().optional(),
  expires_in_days: z
    .number()
    .int()
    .min(1, "Expiration must be at least 1 day.")
    .max(365, "API key expiration cannot exceed 365 days.")
    .nullable()
    .optional(),
});

/**
 * Computes lowercase hex SHA-256 digest of a raw bearer API key.
 * Raw API keys are never persisted in Postgres.
 */
export function hashApiKey(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Generates a fresh scoped developer API key (`gw_live_<32-byte-base64url>`).
 */
export function generateApiKey(): GeneratedApiKey {
  const token = `${API_KEY_PREFIX}${encodeBase64Url(randomBytes(API_KEY_TOKEN_BYTES))}`;
  return {
    token,
    keyPrefix: token.slice(0, 16),
    keyHash: hashApiKey(token),
  };
}

/**
 * Checks whether a bearer token matches the expected Gateward API key prefix shape.
 */
export function isGatewardApiKeyFormat(token: string): boolean {
  return /^gw_live_[A-Za-z0-9_-]{32,128}$/.test(token);
}

/**
 * Verifies whether a granted scope list satisfies the endpoint's required scope.
 */
export function hasRequiredScope(
  grantedScopes: readonly string[],
  requiredScope: ApiKeyScope,
): boolean {
  return grantedScopes.includes(requiredScope);
}
