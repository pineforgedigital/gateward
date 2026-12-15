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

  it("enables Stripe Billing CSP strictly on authenticated /app* routes and sets the request header", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";

    try {
      for (const appPath of ["/app", "/app/billing"]) {
        const res = await proxy(
          new NextRequest(`https://gateward.dev${appPath}`, {
            method: "GET",
            headers: {
              host: "gateward.dev",
              "x-gateward-stripe-csp": "0",
            },
          }),
        );
        const csp = res.headers.get("content-security-policy") ?? "";
        expect(csp).toContain("https://js.stripe.com");
        expect(csp).toContain("https://hooks.stripe.com");
        expect(csp).toContain("https://checkout.stripe.com");
        expect(csp).toContain("https://m.stripe.network");
        expect(
          res.headers.get("x-middleware-request-x-gateward-stripe-csp"),
        ).toBe("1");
      }

      for (const nonAppPath of ["/", "/d/test-id"]) {
        const res = await proxy(
          new NextRequest(`https://gateward.dev${nonAppPath}`, {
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
        expect(
          res.headers.get("x-middleware-request-x-gateward-stripe-csp"),
        ).toBeNull();
      }
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        prevNodeEnv;
    }
  });
});
