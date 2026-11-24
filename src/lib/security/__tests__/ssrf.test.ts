import { describe, expect, it } from "vitest";
import {
  assertSafeStorageEndpoint,
  assertSafeWebhookTarget,
  isBlockedIpAddress,
  isDevLoopbackStorageAllowed,
  isDevLoopbackWebhooksAllowed,
  validateWebhookUrlSyntax,
} from "@/lib/security/ssrf";

describe("Webhook SSRF protection (IPv4, IPv6, metadata & dev loopback)", () => {
  it("blocks RFC1918 private, CGNAT, link-local metadata, loopback, and IPv4-mapped IPv6 addresses", () => {
    const alwaysBlocked = [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "192.0.2.1",
      "198.18.0.1",
      "224.0.0.1",
      "::",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "::ffff:169.254.169.254",
      "::ffff:a9fe:a9fe",
      "::ffff:10.0.0.5",
      "::ffff:192.168.1.10",
    ];
    for (const ip of alwaysBlocked) {
      expect(isBlockedIpAddress(ip, { allowLoopback: false }), `expected blocked: ${ip}`).toBe(true);
      expect(isBlockedIpAddress(ip, { allowLoopback: true }), `expected blocked even with loopback: ${ip}`).toBe(true);
    }

    expect(isBlockedIpAddress("127.0.0.1", { allowLoopback: false })).toBe(true);
    expect(isBlockedIpAddress("::1", { allowLoopback: false })).toBe(true);
    expect(isBlockedIpAddress("127.0.0.1", { allowLoopback: true })).toBe(false);
    expect(isBlockedIpAddress("::1", { allowLoopback: true })).toBe(false);

    expect(isBlockedIpAddress("93.184.216.34", { allowLoopback: false })).toBe(false);
    expect(isBlockedIpAddress("2606:4700:4700::1111", { allowLoopback: false })).toBe(false);
  });

  it("requires HTTPS in production and fails closed on non-localhost app origins", () => {
    expect(
      isDevLoopbackWebhooksAllowed({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://gateward.dev",
        ALLOW_DEV_LOOPBACK_WEBHOOKS: "true",
      }),
    ).toBe(false);

    expect(
      isDevLoopbackWebhooksAllowed({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3001",
        ALLOW_DEV_LOOPBACK_WEBHOOKS: "true",
      }),
    ).toBe(true);

    expect(
      validateWebhookUrlSyntax("http://hooks.example.com/hook", {
        allowDevLoopback: false,
        isProduction: true,
      }).ok,
    ).toBe(false);

    expect(
      validateWebhookUrlSyntax("https://user:pass@hooks.example.com/hook", {
        allowDevLoopback: false,
        isProduction: true,
      }).ok,
    ).toBe(false);

    expect(
      validateWebhookUrlSyntax("http://127.0.0.1:4099/hook", {
        allowDevLoopback: true,
        isProduction: false,
      }).ok,
    ).toBe(true);
  });

  it("blocks hostnames whose DNS records resolve to metadata or private IPs", async () => {
    const blockedDns = await assertSafeWebhookTarget(
      "https://rebind.attacker.example/webhook",
      {
        allowDevLoopback: true,
        lookupFn: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "169.254.169.254", family: 4 },
        ],
      },
    );
    expect(blockedDns.ok).toBe(false);

    const allowedDns = await assertSafeWebhookTarget(
      "https://hooks.example.com/webhook",
      {
        allowDevLoopback: false,
        isProduction: true,
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
      },
    );
    expect(allowedDns.ok).toBe(true);
  });

  it("enforces BYOS S3/R2 SSRF protections and gates dev loopback storage strictly", async () => {
    expect(
      isDevLoopbackStorageAllowed({
        NODE_ENV: "production",
        ALLOW_DEV_LOOPBACK_STORAGE: "true",
      }),
    ).toBe(false);

    expect(
      isDevLoopbackStorageAllowed({
        NODE_ENV: "development",
        ALLOW_DEV_LOOPBACK_STORAGE: "true",
      }),
    ).toBe(true);

    // Cloud metadata & IPv4-mapped IPv6 always blocked even with dev loopback
    for (const target of [
      "http://169.254.169.254/latest",
      "https://[::ffff:10.0.0.5]/bucket",
      "https://192.168.1.50/bucket",
      "http://s3.example.com",
    ]) {
      const res = await assertSafeStorageEndpoint(target, {
        allowDevLoopback: true,
        isProduction: false,
      });
      expect(res.ok, `expected blocked BYOS endpoint: ${target}`).toBe(false);
    }

    // Loopback blocked when allowDevLoopback=false, permitted when true in non-prod
    const loopbackBlocked = await assertSafeStorageEndpoint(
      "http://127.0.0.1:9000",
      {
        allowDevLoopback: false,
        isProduction: true,
      },
    );
    expect(loopbackBlocked.ok).toBe(false);

    const loopbackAllowed = await assertSafeStorageEndpoint(
      "http://localhost:9000",
      {
        allowDevLoopback: true,
        isProduction: false,
        lookupFn: async () => [{ address: "127.0.0.1", family: 4 }],
      },
    );
    expect(loopbackAllowed.ok).toBe(true);
  });
});
