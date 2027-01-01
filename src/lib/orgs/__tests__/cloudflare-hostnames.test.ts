import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CUSTOM_DOMAIN_CNAME_TARGET,
  DEFAULT_OPEN_BETA_MAX_CUSTOM_DOMAINS,
  deleteCloudflareCustomHostname,
  ensureCloudflareCustomHostname,
  extractCaaAuthorityFromErrors,
  getCloudflareCustomHostnameStatus,
  resolveCloudflareHostnamesConfig,
  resolveCustomDomainCnameTarget,
  resolveMaxGlobalCustomDomains,
  resolveTrustedSaasForwardedHost,
  SAAS_EDGE_SECRET_HEADER,
  SAAS_FORWARDED_HOST_HEADER,
} from "@/lib/orgs/cloudflare-hostnames";

const CONFIGURED_ENV = {
  CLOUDFLARE_ZONE_ID: "zone_123",
  CLOUDFLARE_CUSTOM_HOSTNAMES_TOKEN: "tok_secret",
};

describe("cloudflare-hostnames", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null config when either Cloudflare env var is missing", () => {
    expect(resolveCloudflareHostnamesConfig({})).toBeNull();
    expect(
      resolveCloudflareHostnamesConfig({ CLOUDFLARE_ZONE_ID: "zone_123" }),
    ).toBeNull();
    expect(
      resolveCloudflareHostnamesConfig({
        CLOUDFLARE_CUSTOM_HOSTNAMES_TOKEN: "tok_secret",
      }),
    ).toBeNull();
    expect(resolveCloudflareHostnamesConfig(CONFIGURED_ENV)).toEqual({
      zoneId: "zone_123",
      apiToken: "tok_secret",
    });
  });

  it("resolves CNAME target with clean fallback", () => {
    expect(resolveCustomDomainCnameTarget({})).toBe(
      DEFAULT_CUSTOM_DOMAIN_CNAME_TARGET,
    );
    expect(
      resolveCustomDomainCnameTarget({
        NEXT_PUBLIC_CUSTOM_DOMAIN_CNAME_TARGET: "edge.gateward.dev",
      }),
    ).toBe("edge.gateward.dev");
    expect(
      resolveCustomDomainCnameTarget({
        CUSTOM_DOMAIN_CNAME_TARGET: "cname.gateward.dev",
        NEXT_PUBLIC_CUSTOM_DOMAIN_CNAME_TARGET: "edge.gateward.dev",
      }),
    ).toBe("cname.gateward.dev");
  });

  it("defaults global verified custom domain cap to 95 during production Open Beta", () => {
    expect(
      resolveMaxGlobalCustomDomains({
        NODE_ENV: "production",
        BILLING_OPEN_BETA_MODE: "true",
      }),
    ).toBe(DEFAULT_OPEN_BETA_MAX_CUSTOM_DOMAINS);

    expect(
      resolveMaxGlobalCustomDomains({
        NODE_ENV: "production",
        BILLING_OPEN_BETA_MODE: "true",
        MAX_GLOBAL_CUSTOM_DOMAINS: "off",
      }),
    ).toBeNull();

    expect(
      resolveMaxGlobalCustomDomains({
        NODE_ENV: "production",
        BILLING_OPEN_BETA_MODE: "false",
        MAX_GLOBAL_CUSTOM_DOMAINS: "50",
      }),
    ).toBe(50);

    expect(
      resolveMaxGlobalCustomDomains({
        NODE_ENV: "development",
        BILLING_OPEN_BETA_MODE: "true",
      }),
    ).toBeNull();
  });

  it("no-ops cleanly when Cloudflare env vars are unset", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const ensured = await ensureCloudflareCustomHostname(
      "upload.example.com",
      {},
    );
    expect(ensured).toEqual({
      configured: false,
      cloudflareId: null,
      status: null,
      sslStatus: null,
      certificateAuthority: null,
      validationErrors: [],
    });
    expect(
      await getCloudflareCustomHostnameStatus("upload.example.com", {}),
    ).toBeNull();
    await deleteCloudflareCustomHostname("upload.example.com", {});
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("creates custom hostname when absent and is idempotent when present", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, result: [] }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            result: {
              id: "ch_new_1",
              hostname: "upload.acmecpa.com",
              status: "pending",
              ssl: { status: "pending_validation" },
            },
          }),
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            result: [
              {
                id: "ch_new_1",
                hostname: "upload.acmecpa.com",
                status: "active",
                ssl: { status: "active" },
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const first = await ensureCloudflareCustomHostname(
      "upload.acmecpa.com",
      CONFIGURED_ENV,
    );
    expect(first).toEqual({
      configured: true,
      created: true,
      cloudflareId: "ch_new_1",
      status: "pending",
      sslStatus: "pending_validation",
      certificateAuthority: null,
      validationErrors: [],
    });

    const second = await ensureCloudflareCustomHostname(
      "upload.acmecpa.com",
      CONFIGURED_ENV,
    );
    expect(second).toEqual({
      configured: true,
      created: false,
      cloudflareId: "ch_new_1",
      status: "active",
      sslStatus: "active",
      certificateAuthority: null,
      validationErrors: [],
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("deletes custom hostname best-effort and ignores transient failures", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            result: [{ id: "ch_del_1", hostname: "upload.acmecpa.com" }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true }), { status: 200 }),
      );

    await deleteCloudflareCustomHostname("upload.acmecpa.com", CONFIGURED_ENV);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      "/custom_hostnames/ch_del_1",
    );

    fetchMock.mockRejectedValueOnce(new Error("network down"));
    await expect(
      deleteCloudflareCustomHostname("upload.acmecpa.com", CONFIGURED_ENV),
    ).resolves.toBeUndefined();
  });

  it("authenticates Cloudflare SaaS forwarded host headers with timing-safe secret", () => {
    const validSecret = "a".repeat(64);
    const makeHeaders = (secret?: string, host?: string) => {
      const h = new Headers();
      if (secret !== undefined) h.set(SAAS_EDGE_SECRET_HEADER, secret);
      if (host !== undefined) h.set(SAAS_FORWARDED_HOST_HEADER, host);
      return h;
    };

    expect(
      resolveTrustedSaasForwardedHost(
        makeHeaders(validSecret, "upload.acmecpa.com"),
        {},
      ),
    ).toBeNull();
    expect(
      resolveTrustedSaasForwardedHost(
        makeHeaders("short-secret", "upload.acmecpa.com"),
        { CLOUDFLARE_SAAS_EDGE_SECRET: "short-secret" },
      ),
    ).toBeNull();
    expect(
      resolveTrustedSaasForwardedHost(
        makeHeaders("b".repeat(64), "upload.acmecpa.com"),
        { CLOUDFLARE_SAAS_EDGE_SECRET: validSecret },
      ),
    ).toBeNull();
    expect(
      resolveTrustedSaasForwardedHost(
        makeHeaders(validSecret, "  "),
        { CLOUDFLARE_SAAS_EDGE_SECRET: validSecret },
      ),
    ).toBeNull();
    expect(
      resolveTrustedSaasForwardedHost(
        makeHeaders(validSecret, "upload.acmecpa.com"),
        { CLOUDFLARE_SAAS_EDGE_SECRET: validSecret },
      ),
    ).toBe("upload.acmecpa.com");
  });

  it("extracts certificate authority and CAA validation errors from live status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          result: [
            {
              id: "ch_caa_1",
              hostname: "upload.pineforge.digital",
              status: "active",
              ssl: {
                status: "pending_validation",
                certificate_authority: "ssl_com",
                validation_errors: [
                  {
                    message:
                      "CAA records block issuance. Please remove all CAA records or add records for this authority (ssl.com)",
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const status = await getCloudflareCustomHostnameStatus(
      "upload.pineforge.digital",
      CONFIGURED_ENV,
    );
    expect(status).toEqual({
      status: "active",
      sslStatus: "pending_validation",
      certificateAuthority: "ssl_com",
      validationErrors: [
        "CAA records block issuance. Please remove all CAA records or add records for this authority (ssl.com)",
      ],
    });
    expect(extractCaaAuthorityFromErrors(status!.validationErrors)).toBe(
      "ssl.com",
    );
    expect(
      extractCaaAuthorityFromErrors(["Temporary validation timeout"]),
    ).toBeNull();
  });
});
