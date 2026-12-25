#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const repoRoot = process.cwd();
const extDir = path.join(repoRoot, "extensions", "browser");
const manifestPath = path.join(extDir, "manifest.json");

const errors = [];

function fail(msg) {
  errors.push(msg);
}

if (!fs.existsSync(manifestPath)) {
  fail("Missing extensions/browser/manifest.json");
} else {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    fail(`Invalid JSON in manifest.json: ${err.message}`);
  }

  if (manifest) {
    if (manifest.manifest_version !== 3) {
      fail(`Expected manifest_version === 3, got ${manifest.manifest_version}`);
    }

    const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
    const forbiddenPerms = ["<all_urls>", "tabs", "activeTab", "scripting", "webRequest"];
    for (const p of forbiddenPerms) {
      if (perms.includes(p)) {
        fail(`Forbidden permission "${p}" found in manifest.permissions`);
      }
    }
    for (const required of ["storage", "contextMenus", "clipboardWrite"]) {
      if (!perms.includes(required)) {
        fail(`Missing required minimal permission "${required}"`);
      }
    }

    const hostPerms = Array.isArray(manifest.host_permissions)
      ? manifest.host_permissions
      : [];
    for (const hp of hostPerms) {
      if (hp === "<all_urls>" || hp === "*://*/*" || hp === "http://*/*" || hp === "https://*/*") {
        fail(`Broad wildcard "${hp}" is forbidden in host_permissions`);
      }
    }

    const csp = manifest.content_security_policy?.extension_pages ?? "";
    for (const directive of [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "object-src 'none'",
    ]) {
      if (!csp.includes(directive)) {
        fail(`MV3 CSP missing "${directive}"`);
      }
    }

    if (!manifest.browser_specific_settings?.gecko?.id) {
      fail("Missing Firefox browser_specific_settings.gecko.id");
    }

    const referencedPaths = [
      manifest.action?.default_popup,
      manifest.background?.service_worker,
      ...Object.values(manifest.icons ?? {}),
      ...Object.values(manifest.action?.default_icon ?? {}),
    ].filter(Boolean);

    for (const rel of referencedPaths) {
      const full = path.join(extDir, rel);
      if (!fs.existsSync(full)) {
        fail(`Referenced manifest asset missing: ${rel}`);
      } else if (rel.endsWith(".png")) {
        const buf = fs.readFileSync(full);
        const pngSig = "89504e470d0a1a0a";
        if (buf.length < 24 || buf.subarray(0, 8).toString("hex") !== pngSig) {
          fail(`Invalid PNG header in ${rel}`);
        }
      }
    }
  }
}

const htmlFiles = fs.existsSync(extDir)
  ? fs
      .readdirSync(extDir)
      .filter((name) => name.endsWith(".html"))
  : [];

if (!htmlFiles.includes("popup.html")) {
  fail("Missing extensions/browser/popup.html");
}
for (const htmlName of htmlFiles) {
  const html = fs.readFileSync(path.join(extDir, htmlName), "utf8");
  if (/<script\b(?![^>]*\bsrc=)[^>]*>/i.test(html)) {
    fail(`Inline <script> tag found in ${htmlName}`);
  }
  if (/\sstyle\s*=/i.test(html)) {
    fail(`Inline style attribute found in ${htmlName}`);
  }
  if (/\son[a-z]+\s*=/i.test(html)) {
    fail(`Inline event handler attribute found in ${htmlName}`);
  }
}

const jsFiles = fs.existsSync(extDir)
  ? fs
      .readdirSync(extDir)
      .filter((name) => name.endsWith(".js"))
      .map((name) => path.join(extDir, name))
  : [];

if (jsFiles.length < 4) {
  fail("Expected extension ES modules (*.js) in extensions/browser/");
}

for (const file of jsFiles) {
  const base = path.basename(file);
  const content = fs.readFileSync(file, "utf8");
  if (/\beval\s*\(/.test(content) || /\bnew\s+Function\b/.test(content)) {
    fail(`Dynamic code evaluation found in ${base}`);
  }
  if (/\.innerHTML\b/.test(content) || /\bouterHTML\b/.test(content) || /insertAdjacentHTML\b/.test(content)) {
    fail(`Unsafe HTML sink found in ${base}`);
  }
  if (/\bconsole\.(log|info|warn|error|debug)\b/.test(content)) {
    fail(`console.* call found in ${base}`);
  }
  if (/\b(localStorage|sessionStorage)\b/.test(content)) {
    fail(`Forbidden Web Storage (localStorage/sessionStorage) found in ${base}`);
  }
  if (base !== "storage.js" && /\bstorage\.local\b/.test(content)) {
    fail(`Direct storage.local access outside storage.js in ${base}`);
  }
}

if (errors.length > 0) {
  process.stderr.write("Gateward MV3 Extension Verification FAILED:\n");
  for (const err of errors) {
    process.stderr.write(` - ${err}\n`);
  }
  process.exit(1);
}

process.stdout.write(
  `Gateward MV3 extension verified (${jsFiles.length} JS modules, strict CSP, zero deps).\n`,
);
