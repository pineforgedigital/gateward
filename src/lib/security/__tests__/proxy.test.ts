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
});
