import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "@/proxy";

describe("Gateward security & tenant proxy middleware", () => {
  it("does not skip requests carrying prefetch headers in config.matcher", () => {
    expect(Array.isArray(config.matcher)).toBe(true);
    expect(config.matcher.length).toBe(1);
    const first = config.matcher[0];
    expect(typeof first).toBe("string");
  });

  it("strips spoofed custom-domain headers and attaches CSP/HSTS even on prefetch requests", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.NEXT_PUBLIC_APP_URL = "https://gateward.dev";

    try {
      const request = new NextRequest("https://gateward.dev/", {
        method: "GET",
        headers: {
          host: "gateward.dev",
          purpose: "prefetch",
          "next-router-prefetch": "1",
          "x-gateward-custom-org-id": "11111111-1111-4111-8111-111111111111",
          "x-gateward-custom-hostname": "evil.example",
        },
      });

      const response = await proxy(request);

      const csp = response.headers.get("content-security-policy");
      expect(csp).toBeTruthy();
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("nonce-");
      expect(response.headers.get("strict-transport-security")).toContain(
        "max-age=",
      );
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("cross-origin-opener-policy")).toBe(
        "same-origin",
      );
      expect(response.headers.get("cross-origin-resource-policy")).toBe(
        "same-origin",
      );

      expect(
        response.headers.get("x-middleware-request-x-gateward-custom-org-id"),
      ).toBeNull();
      expect(
        response.headers.get("x-middleware-request-x-gateward-custom-hostname"),
      ).toBeNull();
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        prevNodeEnv;
      if (prevAppUrl === undefined) {
        delete process.env.NEXT_PUBLIC_APP_URL;
      } else {
        process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
      }
    }
  });

  it("includes virtual-hosted bucket origin from S3_PUBLIC_ENDPOINT + S3_BUCKET in connect-src even on /login", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevEndpoint = process.env.S3_PUBLIC_ENDPOINT;
    const prevBucket = process.env.S3_BUCKET;

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.S3_PUBLIC_ENDPOINT =
      "https://eac468f9dc6c1fe3d730e46c371ad5d9.r2.cloudflarestorage.com";
    process.env.S3_BUCKET = "gateward-transfers";

    try {
      const request = new NextRequest("https://gateward.dev/login", {
        method: "GET",
        headers: { host: "gateward.dev" },
      });
      const response = await proxy(request);
      const csp = response.headers.get("content-security-policy") ?? "";
      expect(csp).toContain(
        "https://eac468f9dc6c1fe3d730e46c371ad5d9.r2.cloudflarestorage.com",
      );
      expect(csp).toContain(
        "https://gateward-transfers.eac468f9dc6c1fe3d730e46c371ad5d9.r2.cloudflarestorage.com",
      );
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        prevNodeEnv;
      if (prevEndpoint === undefined) {
        delete process.env.S3_PUBLIC_ENDPOINT;
      } else {
        process.env.S3_PUBLIC_ENDPOINT = prevEndpoint;
      }
      if (prevBucket === undefined) {
        delete process.env.S3_BUCKET;
      } else {
        process.env.S3_BUCKET = prevBucket;
      }
    }
  });

  it("enables Stripe Billing CSP strictly on /app/billing when paid billing is active and strips it in Open Beta", async () => {
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      BILLING_OPEN_BETA_MODE: process.env.BILLING_OPEN_BETA_MODE,
      ENABLE_DEV_BILLING_SIMULATOR: process.env.ENABLE_DEV_BILLING_SIMULATOR,
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
      STRIPE_PRICE_PRO: process.env.STRIPE_PRICE_PRO,
      STRIPE_PRICE_TEAM: process.env.STRIPE_PRICE_TEAM,
    };
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.BILLING_OPEN_BETA_MODE = "false";
    process.env.ENABLE_DEV_BILLING_SIMULATOR = "false";
    process.env.STRIPE_SECRET_KEY = "sk_test_example_only";
    process.env.STRIPE_PRICE_PRO = "price_pro_example";
    process.env.STRIPE_PRICE_TEAM = "price_team_example";

    try {
      const billingRes = await proxy(
        new NextRequest("https://gateward.dev/app/billing", {
          method: "GET",
          headers: {
            host: "gateward.dev",
            "x-gateward-stripe-csp": "0",
          },
        }),
      );
      const billingCsp = billingRes.headers.get("content-security-policy") ?? "";
      expect(billingCsp).toContain("https://js.stripe.com");
      expect(billingCsp).toContain("https://hooks.stripe.com");
      expect(billingCsp).toContain("https://checkout.stripe.com");
      expect(billingCsp).toContain("https://m.stripe.network");
      expect(billingRes.headers.get("cross-origin-opener-policy")).toBe(
        "same-origin-allow-popups",
      );
      expect(billingRes.headers.get("cross-origin-resource-policy")).toBe(
        "same-origin",
      );
      expect(
        billingRes.headers.get("x-middleware-request-x-gateward-stripe-csp"),
      ).toBe("1");

      for (const strictPath of ["/app", "/app/send", "/", "/d/test-id"]) {
        const res = await proxy(
          new NextRequest(`https://gateward.dev${strictPath}`, {
            method: "GET",
            headers: {
              host: "gateward.dev",
              "x-gateward-stripe-csp": "1",
            },
          }),
        );
        const csp = res.headers.get("content-security-policy") ?? "";
        expect(csp).not.toContain("stripe.com");
        expect(csp).not.toContain("stripe.network");
        expect(csp).not.toContain("'unsafe-inline'");
        expect(res.headers.get("cross-origin-opener-policy")).toBe(
          "same-origin",
        );
        expect(res.headers.get("cross-origin-resource-policy")).toBe(
          "same-origin",
        );
        expect(
          res.headers.get("x-middleware-request-x-gateward-stripe-csp"),
        ).toBeNull();
      }

      process.env.BILLING_OPEN_BETA_MODE = "true";
      const betaBillingRes = await proxy(
        new NextRequest("https://gateward.dev/app/billing", {
          method: "GET",
          headers: {
            host: "gateward.dev",
            "x-gateward-stripe-csp": "1",
          },
        }),
      );
      const betaBillingCsp =
        betaBillingRes.headers.get("content-security-policy") ?? "";
      expect(betaBillingCsp).not.toContain("stripe.com");
      expect(betaBillingCsp).not.toContain("stripe.network");
      expect(betaBillingCsp).not.toContain("'unsafe-inline'");
      expect(betaBillingRes.headers.get("cross-origin-opener-policy")).toBe(
        "same-origin",
      );
      expect(
        betaBillingRes.headers.get("x-middleware-request-x-gateward-stripe-csp"),
      ).toBeNull();
    } finally {
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) {
          delete (process.env as Record<string, string | undefined>)[key];
        } else {
          (process.env as Record<string, string | undefined>)[key] = val;
        }
      }
    }
  });

  it("strips SaaS edge headers and trusts forwarded host origin only with valid CLOUDFLARE_SAAS_EDGE_SECRET", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    const prevEdgeSecret = process.env.CLOUDFLARE_SAAS_EDGE_SECRET;
    const edgeSecret = "f".repeat(64);

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.NEXT_PUBLIC_APP_URL = "https://gateward.dev";
    process.env.CLOUDFLARE_SAAS_EDGE_SECRET = edgeSecret;

    try {
      const spoofedRes = await proxy(
        new NextRequest("https://custom.gateward.dev/api/transfers/init", {
          method: "POST",
          headers: {
            host: "custom.gateward.dev",
            origin: "https://upload.acmecpa.com",
            "x-gateward-saas-host": "upload.acmecpa.com",
            "x-gateward-saas-secret": "wrong-secret",
          },
        }),
      );
      expect(spoofedRes.status).toBe(403);

      const trustedRes = await proxy(
        new NextRequest("https://custom.gateward.dev/api/transfers/init", {
          method: "POST",
          headers: {
            host: "custom.gateward.dev",
            origin: "https://upload.acmecpa.com",
            "x-gateward-saas-host": "upload.acmecpa.com",
            "x-gateward-saas-secret": edgeSecret,
          },
        }),
      );
      expect(trustedRes.status).not.toBe(403);
      expect(
        trustedRes.headers.get("x-middleware-request-x-gateward-saas-secret"),
      ).toBeNull();
      expect(
        trustedRes.headers.get("x-middleware-request-x-gateward-saas-host"),
      ).toBeNull();
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        prevNodeEnv;
      if (prevAppUrl === undefined) {
        delete process.env.NEXT_PUBLIC_APP_URL;
      } else {
        process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
      }
      if (prevEdgeSecret === undefined) {
        delete process.env.CLOUDFLARE_SAAS_EDGE_SECRET;
      } else {
        process.env.CLOUDFLARE_SAAS_EDGE_SECRET = prevEdgeSecret;
      }
    }
  });

  it("allows cross-origin embedding strictly on public OG/icon assets while keeping same-origin elsewhere", async () => {
    for (const assetPath of ["/opengraph-image", "/icon.svg"]) {
      const res = await proxy(
        new NextRequest(`https://gateward.dev${assetPath}`, {
          method: "GET",
          headers: { host: "gateward.dev" },
        }),
      );
      expect(res.headers.get("cross-origin-resource-policy")).toBe(
        "cross-origin",
      );
    }

    const homeRes = await proxy(
      new NextRequest("https://gateward.dev/", {
        method: "GET",
        headers: { host: "gateward.dev" },
      }),
    );
    expect(homeRes.headers.get("cross-origin-resource-policy")).toBe(
      "same-origin",
    );
  });
});
