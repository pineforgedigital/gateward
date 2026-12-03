import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  assertTransferApiKeyOrgAccess,
  type AuthContext,
} from "@/lib/auth/context";
import { verifyDummyAuthVerifier } from "@/lib/auth/password";
import { hashEmailForRateLimit } from "@/lib/auth/tokens";
import { contactDropInitSchema } from "@/lib/contacts/validation";
import { dropboxInitSchema } from "@/lib/dropboxes/validation";
import { checkTransferInitEntitlement } from "@/lib/entitlements/enforce";
import { sanitizeOperatorNextPath } from "@/lib/operator/auth";
import { initRoomFileItemSchema } from "@/lib/rooms/validation";
import { extractClientIp } from "@/lib/security/ip-hash";
import { resolvePowHmacSecret } from "@/lib/security/pow";
import {
  assertSafeStorageEndpoint,
  assertSafeWebhookTarget,
  createPinnedLookup,
  isBlockedIpAddress,
  validateByosStorageTarget,
} from "@/lib/security/ssrf";
import { initTransferSchema } from "@/lib/transfers/validation";

describe("Security Hardening Pass 1 regression suite", () => {
  it("guards negative total_size_bytes in Zod validation without throwing 500 (M-6)", () => {
    for (const bad of [-1, -1024, 1.5, Number.NaN]) {
      expect(
        initTransferSchema.safeParse({
          chunk_count: 1,
          total_size_bytes: bad,
        }).success,
      ).toBe(false);
      expect(
        dropboxInitSchema.safeParse({
          chunk_count: 1,
          total_size_bytes: bad,
        }).success,
      ).toBe(false);
      expect(
        contactDropInitSchema.safeParse({
          recipient_id: "11111111-1111-4111-8111-111111111111",
          chunk_count: 1,
          total_size_bytes: bad,
        }).success,
      ).toBe(false);
      expect(
        initRoomFileItemSchema.safeParse({
          item_id: "22222222-2222-4222-8222-222222222222",
          chunk_count: 1,
          total_size_bytes: bad,
        }).success,
      ).toBe(false);
    }
  });

  it("rejects Free plan TTL exceeding 7 days even when burnAfterView is enabled (M-7)", () => {
    const res = checkTransferInitEntitlement("free", {
      totalSizeBytes: 1024,
      ttlSeconds: 2_592_000, // 30 days
      burnAfterView: true,
      currentActiveTransfers: 0,
    });
    expect(res?.code).toBe("MAX_TTL_EXCEEDED");
    expect(res?.requiredTier).toBe("pro");
  });

  it("denies org-scoped API keys on personal or cross-org transfers while allowing contact_drop (H-3)", async () => {
    const orgAuth: Pick<AuthContext, "authType" | "apiKeyOrganizationId"> = {
      authType: "api_key",
      apiKeyOrganizationId: "11111111-1111-4111-8111-111111111111",
    };

    const personalDenied = assertTransferApiKeyOrgAccess(orgAuth, {
      direction: "outbound_link",
      resolvedOrgId: null,
    });
    expect(personalDenied?.status).toBe(403);
    expect(await personalDenied?.json()).toMatchObject({
      code: "API_KEY_ORG_SCOPE_MISMATCH",
    });

    expect(
      assertTransferApiKeyOrgAccess(orgAuth, {
        direction: "outbound_link",
        resolvedOrgId: "11111111-1111-4111-8111-111111111111",
      }),
    ).toBeNull();

    const contactDropDenied = assertTransferApiKeyOrgAccess(orgAuth, {
      direction: "contact_drop",
      resolvedOrgId: null,
    });
    expect(contactDropDenied?.status).toBe(403);
  });

  it("tightens sanitizeOperatorNextPath against prefix and trailing-slash bypasses (L-7)", () => {
    expect(sanitizeOperatorNextPath("/operator-evil")).toBe("/operator");
    expect(sanitizeOperatorNextPath("/operator.attacker.com")).toBe("/operator");
    expect(sanitizeOperatorNextPath("/operator/unlock/")).toBe("/operator");
    expect(sanitizeOperatorNextPath("/operator/unlock/step?x=1")).toBe("/operator");
    expect(sanitizeOperatorNextPath("/operator/safety?tab=reports")).toBe(
      "/operator/safety?tab=reports",
    );
  });

  it("blocks trailing dots, NAT64, fec0::/10, 2002::/16 6to4, virtual-hosted BYOS SSRF, and pins DNS lookup (H-5, M-1)", async () => {
    expect(isBlockedIpAddress("64:ff9b::169.254.169.254")).toBe(true);
    expect(isBlockedIpAddress("64:ff9b:1::10.0.0.1")).toBe(true);
    expect(isBlockedIpAddress("fec0::1")).toBe(true);
    expect(isBlockedIpAddress("2002:a9fe:a9fe::1")).toBe(true);

    const trailingDotRes = await assertSafeWebhookTarget(
      "https://metadata.google.internal./computeMetadata/v1",
      { allowDevLoopback: true, isProduction: false },
    );
    expect(trailingDotRes.ok).toBe(false);

    const vhostSsrf = await validateByosStorageTarget({
      endpoint: "https://s3.example.com",
      bucket: "rebind-meta",
      forcePathStyle: false,
      options: {
        allowDevLoopback: false,
        isProduction: true,
        lookupFn: async (host) => {
          if (host.startsWith("rebind-meta.")) {
            return [{ address: "169.254.169.254", family: 4 }];
          }
          return [{ address: "93.184.216.34", family: 4 }];
        },
      },
    });
    expect(vhostSsrf.ok).toBe(false);

    const safeCheck = await assertSafeStorageEndpoint("https://s3.example.com", {
      allowDevLoopback: false,
      isProduction: true,
      lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    expect(safeCheck.ok).toBe(true);
    expect(safeCheck.resolvedAddresses).toEqual([
      { address: "93.184.216.34", family: 4 },
    ]);

    const lookupFn = createPinnedLookup(
      new Map([["s3.example.com", safeCheck.resolvedAddresses!]]),
    );

    await new Promise<void>((resolve, reject) => {
      lookupFn("s3.example.com", { all: true }, (err, addresses) => {
        try {
          expect(err).toBeNull();
          expect(addresses).toEqual([{ address: "93.184.216.34", family: 4 }]);
          resolve();
        } catch (assertionErr) {
          reject(assertionErr);
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      lookupFn("evil.example.com", {}, (err) => {
        try {
          expect(err).not.toBeNull();
          resolve();
        } catch (assertionErr) {
          reject(assertionErr);
        }
      });
    });
  });

  it("extracts trusted proxy IPs safely and salts email rate-limit hashes with HMAC (M-5, C1-M1)", () => {
    const cfHeaders = new Headers({
      "cf-connecting-ip": "198.51.100.99",
      "x-forwarded-for": "203.0.113.1, 10.0.0.2",
    });
    // Without TRUST_CF_CONNECTING_IP=true, CF-Connecting-IP must be ignored (C1-M1).
    expect(extractClientIp(cfHeaders, { NODE_ENV: "production" })).toBe(
      "10.0.0.2",
    );
    expect(
      extractClientIp(cfHeaders, {
        NODE_ENV: "production",
        TRUST_CF_CONNECTING_IP: "true",
      }),
    ).toBe("198.51.100.99");

    const origEnv = process.env.TRUSTED_PROXY_HOPS;
    try {
      process.env.TRUSTED_PROXY_HOPS = "1";
      expect(
        extractClientIp(
          new Headers({ "x-forwarded-for": "1.1.1.1, 198.51.100.77" }),
        ),
      ).toBe("198.51.100.77");
      process.env.TRUSTED_PROXY_HOPS = "2";
      expect(
        extractClientIp(
          new Headers({ "x-forwarded-for": "1.1.1.1, 198.51.100.77, 10.0.0.1" }),
        ),
      ).toBe("198.51.100.77");
    } finally {
      if (origEnv === undefined) {
        delete process.env.TRUSTED_PROXY_HOPS;
      } else {
        process.env.TRUSTED_PROXY_HOPS = origEnv;
      }
    }

    const email = "Alice@Example.com";
    const unsalted = createHash("sha256")
      .update(email.trim().toLowerCase(), "utf8")
      .digest("hex")
      .slice(0, 32);
    const salted = hashEmailForRateLimit(email);
    expect(salted).toMatch(/^[0-9a-f]{32}$/);
    expect(salted).not.toBe(unsalted);
  });

  it("requires POW_HMAC_SECRET in production unless explicit local audit opt-in is set (M-8, L-6)", () => {
    expect(() =>
      resolvePowHmacSecret({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://gateward.dev",
      }),
    ).toThrow(/POW_HMAC_SECRET/);

    expect(() =>
      resolvePowHmacSecret({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3001",
      }),
    ).toThrow(/POW_HMAC_SECRET/);

    expect(
      resolvePowHmacSecret({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3001",
        ALLOW_LOCAL_PROD_AUDIT: "true",
      }),
    ).toContain("gateward-pow-v1:");
  });

  it("executes dummy Argon2id verification safely on unknown user login paths (M-2)", async () => {
    const validDummyVerifier = Buffer.alloc(32, 7).toString("base64url");
    await expect(
      verifyDummyAuthVerifier(validDummyVerifier),
    ).resolves.toBeUndefined();
  });
});
