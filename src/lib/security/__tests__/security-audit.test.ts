import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildContentSecurityPolicy,
  buildSecurityHeaders,
} from "@/lib/security/csp";

function collectFiles(dir: string, predicate: (file: string) => boolean): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, predicate));
    } else if (predicate(fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

const BANNED_THIRD_PARTY_CRYPTO = [
  "crypto-js",
  "tweetnacl",
  "libsodium",
  "libsodium-wrappers",
  "node-forge",
  "sjcl",
  "openpgp",
  "bcryptjs",
];

describe("Gateward static security & threat-model audit", () => {
  const repoRoot = process.cwd();
  const apiDir = path.join(repoRoot, "src", "app", "api");
  const srcDir = path.join(repoRoot, "src");

  it("enforces force-dynamic, no-store responses, and zero console logging in all API routes", () => {
    const routeFiles = collectFiles(
      apiDir,
      (file) => path.basename(file) === "route.ts",
    );
    expect(routeFiles.length).toBeGreaterThanOrEqual(20);

    for (const file of routeFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `${file} missing export const dynamic = "force-dynamic"`).toContain(
        'export const dynamic = "force-dynamic"',
      );
      expect(
        content,
        `${file} must use jsonNoStore / textNoStore / unavailableResponse / rateLimitExceededResponse`,
      ).toMatch(/jsonNoStore|textNoStore|unavailableResponse|rateLimitExceededResponse/);
      expect(content, `${file} must not log with console.*`).not.toMatch(
        /\bconsole\.(log|info|warn|error|debug)\b/,
      );
    }

    const cliDir = path.join(srcDir, "cli");
    const cliFiles = collectFiles(
      cliDir,
      (file) => file.endsWith(".ts") && !file.includes("__tests__"),
    );
    expect(cliFiles.length).toBeGreaterThanOrEqual(4);
    for (const file of cliFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `${file} must write stdout/stderr directly without console.*`).not.toMatch(
        /\bconsole\.(log|info|warn|error|debug)\b/,
      );
    }

    const allSrcFiles = collectFiles(
      srcDir,
      (file) =>
        (file.endsWith(".ts") || file.endsWith(".tsx")) &&
        !file.includes(`${path.sep}__tests__${path.sep}`),
    );
    expect(allSrcFiles.length).toBeGreaterThanOrEqual(80);
    for (const file of allSrcFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(
        content,
        `${file} must not use console.* logging anywhere in src/`,
      ).not.toMatch(/\bconsole\.(log|info|warn|error|debug)\b/);
    }
  });

  it("contains zero JSX dangerouslySetInnerHTML or inline style={{ attributes in src/", () => {
    const tsxFiles = collectFiles(srcDir, (file) => file.endsWith(".tsx"));
    expect(tsxFiles.length).toBeGreaterThanOrEqual(20);

    for (const file of tsxFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `${file} must not use dangerouslySetInnerHTML`).not.toMatch(
        /dangerouslySetInnerHTML\s*=/,
      );
      expect(content, `${file} must not use inline JSX style attributes`).not.toMatch(
        /\sstyle\s*=\s*\{/,
      );
      expect(content, `${file} must not render external http(s) <img> tags`).not.toMatch(
        /<img\b[^>]*\bsrc\s*=\s*["'{`]\s*https?:\/\//i,
      );
    }
  });

  it("confines font-mono uppercase micro-labels strictly to /security and /verify views", () => {
    const tsxFiles = collectFiles(
      srcDir,
      (file) =>
        file.endsWith(".tsx") &&
        !file.includes(`${path.sep}__tests__${path.sep}`),
    );
    for (const file of tsxFiles) {
      const normalized = file.replace(/\\/g, "/");
      if (
        normalized.includes("/(public)/security/") ||
        normalized.includes("/components/verify/") ||
        normalized.includes("/(public)/verify/")
      ) {
        continue;
      }
      const content = fs.readFileSync(file, "utf8");
      expect(
        content,
        `${file} must keep font-mono uppercase strictly inside /security and /verify`,
      ).not.toMatch(/\bfont-mono[^"\n`]*\buppercase\b|\buppercase[^"\n`]*\bfont-mono\b/);
    }
  });

  it("contains no banned third-party JS cryptography packages in package.json", () => {
    const pkgRaw = fs.readFileSync(path.join(repoRoot, "package.json"), "utf8");
    const pkg = JSON.parse(pkgRaw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ]);

    for (const banned of BANNED_THIRD_PARTY_CRYPTO) {
      expect(allDeps.has(banned), `Banned crypto dependency found: ${banned}`).toBe(
        false,
      );
    }
  });

  it("bans Chromium-only File System Access APIs across src/ for 100% baseline browser parity", () => {
    const tsFiles = collectFiles(
      srcDir,
      (file) =>
        (file.endsWith(".ts") || file.endsWith(".tsx")) &&
        path.basename(file) !== "security-audit.test.ts",
    );
    expect(tsFiles.length).toBeGreaterThanOrEqual(40);

    for (const file of tsFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(
        content,
        `${file} must not use Chromium-only picker APIs (showSaveFilePicker/showOpenFilePicker/showDirectoryPicker)`,
      ).not.toMatch(
        /\b(showSaveFilePicker|showOpenFilePicker|showDirectoryPicker)\b/,
      );
      expect(
        content,
        `${file} must not use Chromium/desktop createWritable() instead of Worker FileSystemSyncAccessHandle`,
      ).not.toMatch(/\.createWritable\b/);
    }
  });

  it("includes worker-src 'self' in strict CSP while preserving default-src 'none' and object-src 'none'", () => {
    const csp = buildContentSecurityPolicy({
      nonce: "testNonce123",
      isDev: false,
      storageOrigin: "https://r2.example.com",
      allowByosHttpsConnect: true,
    });
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("https:");
    expect(csp).toContain("upgrade-insecure-requests");

    const localLoopbackCsp = buildContentSecurityPolicy({
      nonce: "testNonce123",
      isDev: false,
      storageOrigin: null,
      additionalConnectOrigins: ["http://localhost:9000"],
      allowByosHttpsConnect: true,
      allowInsecureLocalStorage: true,
    });
    expect(localLoopbackCsp).toContain("default-src 'none'");
    expect(localLoopbackCsp).toContain("object-src 'none'");
    expect(localLoopbackCsp).toContain("http://localhost:9000");
    expect(localLoopbackCsp).not.toContain("upgrade-insecure-requests");

    expect(csp).not.toContain("stripe.com");
    const billingCsp = buildContentSecurityPolicy({
      nonce: "testNonce123",
      isDev: false,
      storageOrigin: null,
      allowStripeBilling: true,
    });
    expect(billingCsp).toContain("https://js.stripe.com");
    expect(billingCsp).toContain("https://hooks.stripe.com");
    expect(billingCsp).toContain("https://api.stripe.com");
    expect(billingCsp).toContain("default-src 'none'");
    expect(billingCsp).toContain("object-src 'none'");

    const defaultHeaders = buildSecurityHeaders({
      nonce: "testNonce123",
      isDev: false,
      storageOrigin: null,
    });
    expect(defaultHeaders["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(defaultHeaders["Cross-Origin-Resource-Policy"]).toBe("same-origin");

    const billingHeaders = buildSecurityHeaders({
      nonce: "testNonce123",
      isDev: false,
      storageOrigin: null,
      allowStripeBilling: true,
    });
    expect(billingHeaders["Cross-Origin-Opener-Policy"]).toBe(
      "same-origin-allow-popups",
    );
    expect(billingHeaders["Cross-Origin-Resource-Policy"]).toBe("same-origin");
  });

  it("restricts history.replaceState calls to the Strict-Mode-safe fragment-key-cache helper", () => {
    const approvedHelperPath = path.resolve(
      srcDir,
      "lib",
      "security",
      "fragment-key-cache.ts",
    );
    const tsFiles = collectFiles(
      srcDir,
      (file) =>
        (file.endsWith(".ts") || file.endsWith(".tsx")) &&
        !file.includes(`${path.sep}__tests__${path.sep}`),
    );
    expect(tsFiles.length).toBeGreaterThanOrEqual(40);

    for (const file of tsFiles) {
      if (path.resolve(file) === approvedHelperPath) {
        continue;
      }
      const content = fs.readFileSync(file, "utf8");
      expect(
        content,
        `${file} must not call history.replaceState directly; use src/lib/security/fragment-key-cache.ts so React Strict Mode remounts do not lose scrubbed fragments/tokens`,
      ).not.toMatch(/\bhistory\.replaceState\s*\(/);
    }
  });

  it("ensures every API route querying plan_tier in SQL also resolves plan_override_tier", () => {
    const apiDir = path.resolve(srcDir, "app", "api");
    const routeFiles = collectFiles(apiDir, (file) =>
      file.endsWith(`${path.sep}route.ts`),
    );
    expect(routeFiles.length).toBeGreaterThanOrEqual(50);

    // Narrow allowlist of routes that intentionally read/write raw billing or operator plan_tier columns directly.
    const rawPlanTierSqlAllowlist = new Set([
      "billing/webhooks/stripe/route.ts",
      "operator/users/route.ts",
      "operator/users/[id]/route.ts",
      "operator/users/[id]/plan-override/route.ts",
      "operator/orgs/route.ts",
      "operator/overview/route.ts",
    ]);

    for (const file of routeFiles) {
      const rel = path.relative(apiDir, file).split(path.sep).join("/");
      if (rawPlanTierSqlAllowlist.has(rel)) {
        continue;
      }
      const content = fs.readFileSync(file, "utf8");
      const sqlBlocks = content.match(/`[^`]*`/g) ?? [];
      const sqlTouchesPlanTier = sqlBlocks.some(
        (block) =>
          /\b(?:SELECT|UPDATE|SET|RETURNING|FROM)\b/i.test(block) &&
          /\b(?:[a-z_]+\.)?plan_tier\b/.test(block),
      );
      if (sqlTouchesPlanTier) {
        expect(
          content,
          `${rel} references plan_tier in SQL without selecting plan_override_tier`,
        ).toContain("plan_override_tier");
        expect(
          content,
          `${rel} references plan_tier in SQL without calling resolveEffectivePlanTier`,
        ).toContain("resolveEffectivePlanTier");
      }
    }
  });
});
