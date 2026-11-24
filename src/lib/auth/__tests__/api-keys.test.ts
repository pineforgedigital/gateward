import { describe, expect, it } from "vitest";
import {
  API_KEY_SCOPES,
  createApiKeySchema,
  generateApiKey,
  hashApiKey,
  hasRequiredScope,
  isGatewardApiKeyFormat,
} from "@/lib/auth/api-keys";

describe("Scoped API Key generation, hashing & validation", () => {
  it("generates gw_live_ tokens whose prefix and SHA-256 digest are deterministic", () => {
    const generated = generateApiKey();
    expect(generated.token.startsWith("gw_live_")).toBe(true);
    expect(generated.token.length).toBe(51);
    expect(isGatewardApiKeyFormat(generated.token)).toBe(true);
    expect(generated.keyPrefix).toBe(generated.token.slice(0, 16));
    expect(generated.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(generated.token)).toBe(generated.keyHash);
    expect(generated.keyHash).not.toContain(generated.token);
  });

  it("enforces granular API scopes and rejects unknown or empty scopes", () => {
    expect(hasRequiredScope(["transfers:write", "audit:read"], "audit:read")).toBe(true);
    expect(hasRequiredScope(["transfers:write", "audit:read"], "transfers:read")).toBe(false);
    expect(hasRequiredScope(["transfers:write"], "dropboxes:manage")).toBe(false);

    const parsedValid = createApiKeySchema.safeParse({
      name: "CLI Automation Key",
      scopes: [...API_KEY_SCOPES, "transfers:write"],
      expires_in_days: 30,
    });
    expect(parsedValid.success).toBe(true);
    if (parsedValid.success) {
      expect(parsedValid.data.scopes.length).toBe(API_KEY_SCOPES.length);
    }

    expect(
      createApiKeySchema.safeParse({ name: "Bad Key", scopes: [] }).success,
    ).toBe(false);
    expect(
      createApiKeySchema.safeParse({ name: "Bad Key", scopes: ["admin:all"] }).success,
    ).toBe(false);
  });
});
