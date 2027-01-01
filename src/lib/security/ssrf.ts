import type { LookupAddress, LookupOptions } from "node:dns";
import { lookup } from "node:dns/promises";
import { Agent as HttpAgent, request as httpRequest } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { isIPv4, isIPv6, type LookupFunction } from "node:net";

export type DnsLookupFn = (
  hostname: string,
) => Promise<{ address: string; family: number }[]>;

export interface ResolvedIpRecord {
  readonly address: string;
  readonly family: number;
}

export interface SsrfValidationOptions {
  readonly allowDevLoopback?: boolean;
  readonly isProduction?: boolean;
  readonly lookupFn?: DnsLookupFn;
}

export interface SsrfValidationResult {
  readonly ok: boolean;
  readonly normalizedUrl?: string;
  readonly resolvedAddresses?: readonly ResolvedIpRecord[];
  readonly error?: string;
}

const LOOPBACK_APP_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const BLOCKED_HOSTNAMES = new Set([
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
]);
const BLOCKED_SUFFIXES = [".local", ".internal", ".localhost", ".arpa"];

/**
 * Permits `http://127.0.0.1` / `http://[::1]` webhook targets ONLY when explicitly
 * opted in via `ALLOW_DEV_LOOPBACK_WEBHOOKS=true` AND `NEXT_PUBLIC_APP_URL` is local.
 * Fails closed on any non-localhost production domain.
 */
export function isDevLoopbackWebhooksAllowed(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.ALLOW_DEV_LOOPBACK_WEBHOOKS?.trim().toLowerCase() !== "true") {
    return false;
  }

  const rawAppUrl = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!rawAppUrl) {
    return env.NODE_ENV !== "production";
  }

  try {
    const parsed = new URL(rawAppUrl);
    return LOOPBACK_APP_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Permits `http://127.0.0.1` / `http://localhost` / `http://[::1]` BYOS storage endpoints
 * ONLY when `ALLOW_DEV_LOOPBACK_STORAGE=true` (or `ALLOW_DEV_LOOPBACK_WEBHOOKS=true`)
 * AND `NEXT_PUBLIC_APP_URL` is local.
 */
export function isDevLoopbackStorageAllowed(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const storageFlag =
    env.ALLOW_DEV_LOOPBACK_STORAGE?.trim().toLowerCase() === "true" ||
    env.ALLOW_DEV_LOOPBACK_WEBHOOKS?.trim().toLowerCase() === "true";
  if (!storageFlag) {
    return false;
  }

  const rawAppUrl = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!rawAppUrl) {
    return env.NODE_ENV !== "production";
  }

  try {
    const parsed = new URL(rawAppUrl);
    return LOOPBACK_APP_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseIpv4ToUint32(ip: string): number | null {
  if (!isIPv4(ip)) {
    return null;
  }
  const parts = ip.split(".");
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    const octet = Number.parseInt(part, 10);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return null;
    }
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function ipv4InCidr(ipv4Int: number, baseInt: number, prefixBits: number): boolean {
  const mask =
    prefixBits === 0 ? 0 : (0xffff_ffff << (32 - prefixBits)) >>> 0;
  return (ipv4Int & mask) === (baseInt & mask);
}

function expandIpv6Hextets(rawIp: string): number[] | null {
  const withoutZone = rawIp.split("%")[0] ?? "";
  let ip = withoutZone.toLowerCase();

  // Handle IPv4-embedded IPv6 such as ::ffff:169.254.169.254
  const lastColon = ip.lastIndexOf(":");
  if (lastColon !== -1 && ip.includes(".")) {
    const ipv4Part = ip.slice(lastColon + 1);
    const v4 = parseIpv4ToUint32(ipv4Part);
    if (v4 === null) {
      return null;
    }
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const sides = ip.split("::");
  if (sides.length > 2) {
    return null;
  }

  const left = sides[0] ? sides[0].split(":").filter(Boolean) : [];
  const right = sides[1] ? sides[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (sides.length === 1 && left.length !== 8) {
    return null;
  }
  if (sides.length === 2 && missing < 0) {
    return null;
  }

  const allGroups = [
    ...left,
    ...Array.from({ length: Math.max(0, missing) }, () => "0"),
    ...right,
  ];
  if (allGroups.length !== 8) {
    return null;
  }

  const result: number[] = [];
  for (const grp of allGroups) {
    if (!/^[0-9a-f]{1,4}$/.test(grp)) {
      return null;
    }
    result.push(Number.parseInt(grp, 16));
  }
  return result;
}

function isBlockedIpv4Int(ipv4: number, allowLoopback: boolean): boolean {
  // 127.0.0.0/8 loopback
  if (ipv4InCidr(ipv4, 0x7f00_0000, 8)) {
    return !allowLoopback;
  }
  // 0.0.0.0/8 "this network"
  if (ipv4InCidr(ipv4, 0x0000_0000, 8)) return true;
  // 10.0.0.0/8 RFC1918
  if (ipv4InCidr(ipv4, 0x0a00_0000, 8)) return true;
  // 100.64.0.0/10 CGNAT
  if (ipv4InCidr(ipv4, 0x6440_0000, 10)) return true;
  // 169.254.0.0/16 link-local & AWS/GCP/Azure metadata (ALWAYS blocked)
  if (ipv4InCidr(ipv4, 0xa9fe_0000, 16)) return true;
  // 172.16.0.0/12 RFC1918
  if (ipv4InCidr(ipv4, 0xac10_0000, 12)) return true;
  // 192.0.0.0/24 IETF protocol assignments
  if (ipv4InCidr(ipv4, 0xc000_0000, 24)) return true;
  // 192.0.2.0/24 TEST-NET-1
  if (ipv4InCidr(ipv4, 0xc000_0200, 24)) return true;
  // 192.88.99.0/24 6to4 relay anycast (deprecated, non-global)
  if (ipv4InCidr(ipv4, 0xc058_6300, 24)) return true;
  // 192.168.0.0/16 RFC1918
  if (ipv4InCidr(ipv4, 0xc0a8_0000, 16)) return true;
  // 198.18.0.0/15 benchmark
  if (ipv4InCidr(ipv4, 0xc612_0000, 15)) return true;
  // 198.51.100.0/24 TEST-NET-2
  if (ipv4InCidr(ipv4, 0xc633_6400, 24)) return true;
  // 203.0.113.0/24 TEST-NET-3
  if (ipv4InCidr(ipv4, 0xcb00_7100, 24)) return true;
  // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  if (ipv4InCidr(ipv4, 0xe000_0000, 4) || ipv4InCidr(ipv4, 0xf000_0000, 4)) {
    return true;
  }

  return false;
}

/**
 * Returns true if an IPv4, IPv6, or IPv4-mapped IPv6 address points to a private,
 * metadata, link-local, unique-local, multicast, or disallowed loopback range.
 */
export function isBlockedIpAddress(
  rawIp: string,
  options?: { allowLoopback?: boolean },
): boolean {
  const allowLoopback = options?.allowLoopback === true;
  const trimmed = rawIp.trim().replace(/^\[|\]$/g, "");

  const v4 = parseIpv4ToUint32(trimmed);
  if (v4 !== null) {
    return isBlockedIpv4Int(v4, allowLoopback);
  }

  if (!isIPv6(trimmed)) {
    return true;
  }

  const hextets = expandIpv6Hextets(trimmed);
  if (!hextets) {
    return true;
  }

  const isAllZero = hextets.every((h) => h === 0);
  if (isAllZero) {
    // :: unspecified
    return true;
  }

  const isLoopbackV6 =
    hextets.slice(0, 7).every((h) => h === 0) && hextets[7] === 1;
  if (isLoopbackV6) {
    return !allowLoopback;
  }

  // Check IPv4-mapped (::ffff:w.x.y.z) and IPv4-compatible (::w.x.y.z)
  const isV4Mapped =
    hextets.slice(0, 5).every((h) => h === 0) && hextets[5] === 0xffff;
  const isV4Compatible = hextets.slice(0, 6).every((h) => h === 0);
  if (isV4Mapped || isV4Compatible) {
    const mappedV4 = (((hextets[6]! << 16) | hextets[7]!) >>> 0) >>> 0;
    return isBlockedIpv4Int(mappedV4, allowLoopback);
  }

  // Check IPv4-translated (::ffff:0:0:0/96)
  const isV4Translated =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0xffff &&
    hextets[5] === 0;
  if (isV4Translated) {
    return true;
  }

  // 100::/64 Discard-Only IPv6 (RFC 6666)
  if (
    hextets[0] === 0x0100 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0
  ) {
    return true;
  }

  // 2001::/32 Teredo tunneling
  if (hextets[0] === 0x2001 && hextets[1] === 0x0000) {
    return true;
  }

  // NAT64 well-known (64:ff9b::/96) & local-use (64:ff9b:1::/48)
  if (
    hextets[0] === 0x0064 &&
    hextets[1] === 0xff9b &&
    ((hextets[2] === 0 &&
      hextets[3] === 0 &&
      hextets[4] === 0 &&
      hextets[5] === 0) ||
      hextets[2] === 0x0001)
  ) {
    return true;
  }
  // 6to4 (2002::/16) wrapping embedded IPv4 in hextets 1..2
  if (hextets[0] === 0x2002) {
    const embeddedV4 = (((hextets[1]! << 16) | hextets[2]!) >>> 0) >>> 0;
    if (isBlockedIpv4Int(embeddedV4, allowLoopback)) {
      return true;
    }
  }
  // fc00::/7 Unique Local IPv6
  if ((hextets[0]! & 0xfe00) === 0xfc00) {
    return true;
  }
  // fe80::/10 Link-Local IPv6
  if ((hextets[0]! & 0xffc0) === 0xfe80) {
    return true;
  }
  // fec0::/10 Deprecated Site-Local IPv6
  if ((hextets[0]! & 0xffc0) === 0xfec0) {
    return true;
  }
  // ff00::/8 Multicast IPv6
  if ((hextets[0]! & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

function isLoopbackLiteralOrLocalhost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (lower === "localhost" || lower === "::1") {
    return true;
  }
  const v4 = parseIpv4ToUint32(lower);
  return v4 !== null && ipv4InCidr(v4, 0x7f00_0000, 8);
}

function validateTargetUrlSyntax(
  rawUrl: string,
  targetLabel: string,
  options?: SsrfValidationOptions,
): SsrfValidationResult {
  const allowDevLoopback =
    options?.allowDevLoopback ?? isDevLoopbackWebhooksAllowed();
  const isProd = options?.isProduction ?? process.env.NODE_ENV === "production";

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: `${targetLabel} must be a valid URL.` };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: `${targetLabel} must not contain embedded credentials.`,
    };
  }

  const rawHostname = parsed.hostname.toLowerCase();
  const hostname = rawHostname.replace(/\.+$/, "");
  if (!hostname) {
    return { ok: false, error: `${targetLabel} is missing a hostname.` };
  }
  if (rawHostname !== hostname) {
    parsed.hostname = hostname;
  }

  const isLoopbackHost = isLoopbackLiteralOrLocalhost(hostname);
  if (parsed.protocol === "https:") {
    // Allowed everywhere unless host resolves to blocked IP.
  } else if (parsed.protocol === "http:") {
    if (!allowDevLoopback || !isLoopbackHost) {
      return {
        ok: false,
        error: isProd
          ? `${targetLabel}s must use HTTPS.`
          : `${targetLabel}s must use HTTPS (unless explicit dev loopback is enabled for 127.0.0.1/::1).`,
      };
    }
  } else {
    return {
      ok: false,
      error: `${targetLabel} scheme must be HTTPS.`,
    };
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    (!allowDevLoopback &&
      BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix)))
  ) {
    return {
      ok: false,
      error: `${targetLabel} target hostname is not allowed.`,
    };
  }

  const bareHost = hostname.replace(/^\[|\]$/g, "");
  if (isIPv4(bareHost) || isIPv6(bareHost)) {
    const allowLoopback = allowDevLoopback && isLoopbackHost;
    if (isBlockedIpAddress(bareHost, { allowLoopback })) {
      return {
        ok: false,
        error: `${targetLabel} target IP address is blocked by SSRF protection.`,
      };
    }
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}

/**
 * Validates static webhook URL syntax & scheme policy before DNS resolution.
 */
export function validateWebhookUrlSyntax(
  rawUrl: string,
  options?: SsrfValidationOptions,
): SsrfValidationResult {
  return validateTargetUrlSyntax(rawUrl, "Webhook URL", options);
}

async function defaultDnsLookup(
  hostname: string,
): Promise<{ address: string; family: number }[]> {
  return lookup(hostname, { all: true, verbatim: true });
}

async function assertSafeTargetUrl(
  rawUrl: string,
  targetLabel: string,
  defaultAllowDevLoopback: boolean,
  options?: SsrfValidationOptions,
): Promise<SsrfValidationResult> {
  const effectiveOptions: SsrfValidationOptions = {
    ...options,
    allowDevLoopback: options?.allowDevLoopback ?? defaultAllowDevLoopback,
  };
  const syntax = validateTargetUrlSyntax(rawUrl, targetLabel, effectiveOptions);
  if (!syntax.ok || !syntax.normalizedUrl) {
    return syntax;
  }

  const allowDevLoopback = effectiveOptions.allowDevLoopback === true;
  const parsed = new URL(syntax.normalizedUrl);
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "");
  const isLoopbackHost = isLoopbackLiteralOrLocalhost(bareHost);
  const allowLoopbackIp = allowDevLoopback && isLoopbackHost;

  if (isIPv4(bareHost) || isIPv6(bareHost)) {
    return {
      ...syntax,
      resolvedAddresses: [{ address: bareHost, family: isIPv4(bareHost) ? 4 : 6 }],
    };
  }

  let resolved: { address: string; family: number }[];
  try {
    const lookupFn = options?.lookupFn ?? defaultDnsLookup;
    resolved = await lookupFn(bareHost);
  } catch {
    return {
      ok: false,
      error: `${targetLabel} hostname could not be resolved.`,
    };
  }

  if (!resolved || resolved.length === 0) {
    return {
      ok: false,
      error: `${targetLabel} hostname resolved to no IP addresses.`,
    };
  }

  for (const record of resolved) {
    if (isBlockedIpAddress(record.address, { allowLoopback: allowLoopbackIp })) {
      return {
        ok: false,
        error: `${targetLabel} hostname resolved to a private, metadata, or blocked IP range.`,
      };
    }
  }

  return {
    ...syntax,
    resolvedAddresses: resolved,
  };
}

/**
 * Performs full pre-registration / pre-dispatch SSRF validation, including
 * DNS resolution and checks against private, loopback, metadata, and IPv4-mapped IPv6 ranges.
 */
export async function assertSafeWebhookTarget(
  rawUrl: string,
  options?: SsrfValidationOptions,
): Promise<SsrfValidationResult> {
  return assertSafeTargetUrl(
    rawUrl,
    "Webhook",
    isDevLoopbackWebhooksAllowed(),
    options,
  );
}

/**
 * Validates BYOS S3/R2 endpoint URLs against SSRF (always blocking cloud metadata
 * and private/link-local CIDRs; permitting localhost only when dev loopback storage is enabled).
 */
export async function assertSafeStorageEndpoint(
  rawUrl: string,
  options?: SsrfValidationOptions,
): Promise<SsrfValidationResult> {
  return assertSafeTargetUrl(
    rawUrl,
    "Storage endpoint",
    isDevLoopbackStorageAllowed(),
    options,
  );
}

function normalizeLookupHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
}

/**
 * Builds a `net.LookupFunction` pinned exclusively to pre-validated IP addresses
 * so socket connections never re-resolve via DNS (preventing DNS-rebinding TOCTOU).
 * Supports both single-record callbacks and `{ all: true }` (Node 26 autoSelectFamily).
 */
export function createPinnedLookup(
  pinnedHosts: ReadonlyMap<string, readonly ResolvedIpRecord[]>,
): LookupFunction {
  const normalizedMap = new Map<string, readonly ResolvedIpRecord[]>();
  for (const [host, records] of pinnedHosts.entries()) {
    normalizedMap.set(normalizeLookupHostname(host), records);
  }

  return ((
    hostname: string,
    options: LookupOptions,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void,
  ) => {
    const records = normalizedMap.get(normalizeLookupHostname(hostname));
    if (!records || records.length === 0) {
      const err = Object.assign(
        new Error(`Pinned DNS lookup rejected unexpected host: ${hostname}`),
        { code: "ENOTFOUND" },
      ) as NodeJS.ErrnoException;
      if (options?.all) {
        callback(err, []);
      } else {
        callback(err, "", 4);
      }
      return;
    }

    const familyFilter =
      options?.family === 4 || options?.family === 6 ? options.family : null;
    const filtered = familyFilter
      ? records.filter((r) => r.family === familyFilter)
      : records;

    if (filtered.length === 0) {
      const err = Object.assign(
        new Error(`Pinned DNS lookup had no matching address family for ${hostname}`),
        { code: "ENOTFOUND" },
      ) as NodeJS.ErrnoException;
      if (options?.all) {
        callback(err, []);
      } else {
        callback(err, "", 4);
      }
      return;
    }

    if (options?.all) {
      callback(
        null,
        filtered.map((r) => ({ address: r.address, family: r.family })),
      );
      return;
    }

    const first = filtered[0]!;
    callback(null, first.address, first.family);
  }) as LookupFunction;
}

/**
 * Creates non-pooled Node `http.Agent` / `https.Agent` instances bound to pinned IPs.
 */
export function createPinnedHttpAgents(
  pinnedHosts: ReadonlyMap<string, readonly ResolvedIpRecord[]>,
): { httpAgent: HttpAgent; httpsAgent: HttpsAgent } {
  const lookupFn = createPinnedLookup(pinnedHosts);
  return {
    httpAgent: new HttpAgent({ keepAlive: false, lookup: lookupFn }),
    httpsAgent: new HttpsAgent({ keepAlive: false, lookup: lookupFn }),
  };
}

export interface PinnedHttpResponse {
  readonly status: number;
  readonly bodyBuffer: Buffer;
}

/**
 * Sends a single outbound HTTP/HTTPS request pinned to validated IP addresses with
 * redirects disabled (`manual`) and bounded response buffering.
 */
export async function sendPinnedHttpRequest(params: {
  url: string;
  resolvedAddresses: readonly ResolvedIpRecord[];
  method?: "POST" | "GET";
  headers?: Readonly<Record<string, string>>;
  body?: string;
  timeoutMs: number;
  maxResponseBytes: number;
}): Promise<PinnedHttpResponse> {
  const parsed = new URL(params.url);
  const bareHost = normalizeLookupHostname(parsed.hostname);
  const pinnedMap = new Map<string, readonly ResolvedIpRecord[]>([
    [bareHost, params.resolvedAddresses],
  ]);
  const { httpAgent, httpsAgent } = createPinnedHttpAgents(pinnedMap);
  const isHttps = parsed.protocol === "https:";
  const requestFn = isHttps ? httpsRequest : httpRequest;

  return new Promise<PinnedHttpResponse>((resolve, reject) => {
    let settled = false;
    let wallClockTimer: ReturnType<typeof setTimeout> | null = null;
    const clearWallClockTimer = () => {
      if (wallClockTimer !== null) {
        clearTimeout(wallClockTimer);
        wallClockTimer = null;
      }
    };
    const finishResolve = (res: PinnedHttpResponse) => {
      if (settled) return;
      settled = true;
      clearWallClockTimer();
      httpAgent.destroy();
      httpsAgent.destroy();
      resolve(res);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearWallClockTimer();
      httpAgent.destroy();
      httpsAgent.destroy();
      reject(err);
    };

    const req = requestFn(
      parsed,
      {
        method: params.method ?? "POST",
        headers: params.headers,
        agent: isHttps ? httpsAgent : httpAgent,
        timeout: params.timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 500;
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let truncated = false;

        res.on("data", (chunk: Buffer | string) => {
          const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          if (totalBytes >= params.maxResponseBytes) {
            return;
          }
          const remaining = params.maxResponseBytes - totalBytes;
          const slice =
            buf.byteLength > remaining ? buf.subarray(0, remaining) : buf;
          chunks.push(slice);
          totalBytes += slice.byteLength;
          if (totalBytes >= params.maxResponseBytes) {
            truncated = true;
            res.destroy();
            finishResolve({ status, bodyBuffer: Buffer.concat(chunks) });
          }
        });

        res.on("end", () => {
          finishResolve({ status, bodyBuffer: Buffer.concat(chunks) });
        });

        res.on("close", () => {
          if (truncated) {
            finishResolve({ status, bodyBuffer: Buffer.concat(chunks) });
          }
        });

        res.on("error", (err) => {
          if (truncated) {
            finishResolve({ status, bodyBuffer: Buffer.concat(chunks) });
            return;
          }
          finishReject(err);
        });
      },
    );

    // Enforce a hard total wall-clock deadline so slow-drip responses cannot exceed timeoutMs (C1-M2).
    const boundedTimeoutMs = Math.max(1, Math.floor(params.timeoutMs));
    wallClockTimer = setTimeout(() => {
      const timeoutErr = new Error(
        `Outbound request exceeded wall-clock timeout (${boundedTimeoutMs}ms).`,
      );
      req.destroy(timeoutErr);
      finishReject(timeoutErr);
    }, boundedTimeoutMs);
    wallClockTimer.unref?.();

    req.on("timeout", () => {
      req.destroy(new Error(`Outbound request timed out after ${boundedTimeoutMs}ms.`));
    });

    req.on("error", (err) => {
      finishReject(err);
    });

    if (params.body !== undefined) {
      req.write(params.body);
    }
    req.end();
  });
}

export type ByosValidationResult =
  | {
      readonly ok: true;
      readonly normalizedEndpoint: string;
      readonly hostRecords: ReadonlyMap<string, readonly ResolvedIpRecord[]>;
    }
  | { readonly ok: false; readonly error: string };

/**
 * Validates BYOS S3/R2 endpoints and (when `forcePathStyle === false`) virtual-hosted
 * `${bucket}.${endpointHost}` DNS resolution to prevent S3-specific SSRF/DNS rebinding.
 */
export async function validateByosStorageTarget(params: {
  endpoint: string;
  bucket: string;
  forcePathStyle: boolean;
  options?: SsrfValidationOptions;
}): Promise<ByosValidationResult> {
  const baseCheck = await assertSafeStorageEndpoint(
    params.endpoint,
    params.options,
  );
  if (!baseCheck.ok || !baseCheck.normalizedUrl || !baseCheck.resolvedAddresses) {
    return {
      ok: false,
      error: baseCheck.error ?? "Invalid BYOS storage endpoint URL.",
    };
  }

  const parsedBase = new URL(baseCheck.normalizedUrl);
  const hostRecords = new Map<string, readonly ResolvedIpRecord[]>([
    [
      normalizeLookupHostname(parsedBase.hostname),
      baseCheck.resolvedAddresses,
    ],
  ]);

  const trimmedBucket = params.bucket.trim();
  if (!params.forcePathStyle && trimmedBucket.length > 0) {
    const vhostUrl = `${parsedBase.protocol}//${trimmedBucket}.${parsedBase.host}`;
    const vhostCheck = await assertSafeStorageEndpoint(vhostUrl, params.options);
    if (!vhostCheck.ok || !vhostCheck.normalizedUrl || !vhostCheck.resolvedAddresses) {
      return {
        ok: false,
        error:
          vhostCheck.error ??
          "Virtual-hosted BYOS bucket hostname failed SSRF validation.",
      };
    }
    const parsedVhost = new URL(vhostCheck.normalizedUrl);
    hostRecords.set(
      normalizeLookupHostname(parsedVhost.hostname),
      vhostCheck.resolvedAddresses,
    );
  }

  return {
    ok: true,
    normalizedEndpoint: parsedBase.origin,
    hostRecords,
  };
}
