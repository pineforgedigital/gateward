#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const repoRoot = process.cwd();
const extDir = path.join(repoRoot, "extensions", "browser");
const distDir = path.join(repoRoot, "dist");

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  return {
    dosTime: (hours << 11) | (minutes << 5) | seconds,
    dosDate: ((year - 1980) << 9) | (month << 5) | day,
  };
}

function buildStoreZip(entries) {
  const encoder = new TextEncoder();
  const prepared = [];
  let localSectionBytes = 0;
  let centralDirBytes = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name.replace(/\\/g, "/"));
    const crc = computeCrc32(entry.data);
    const { dosTime, dosDate } = toDosTimeDate(entry.modifiedAt ?? new Date());

    prepared.push({
      nameBytes,
      data: entry.data,
      crc,
      dosTime,
      dosDate,
      localHeaderOffset: localSectionBytes,
    });

    localSectionBytes += 30 + nameBytes.length + entry.data.length;
    centralDirBytes += 46 + nameBytes.length;
  }

  const buffer = new ArrayBuffer(localSectionBytes + centralDirBytes + 22);
  const out = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let offset = 0;

  for (const item of prepared) {
    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 0x0800, true);
    view.setUint16(offset + 8, 0, true);
    view.setUint16(offset + 10, item.dosTime, true);
    view.setUint16(offset + 12, item.dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.data.length, true);
    view.setUint32(offset + 22, item.data.length, true);
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);
    out.set(item.nameBytes, offset + 30);
    offset += 30 + item.nameBytes.length;
    out.set(item.data, offset);
    offset += item.data.length;
  }

  const centralDirOffset = offset;

  for (const item of prepared) {
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, 0x0800, true);
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, item.dosTime, true);
    view.setUint16(offset + 14, item.dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.data.length, true);
    view.setUint32(offset + 24, item.data.length, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, item.localHeaderOffset, true);
    out.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  }

  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralDirBytes, true);
  view.setUint32(offset + 16, centralDirOffset, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

function collectRuntimeFiles(dir, prefix = "") {
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectRuntimeFiles(full, rel));
      continue;
    }
    if (rel === "README.md" || rel.endsWith(".d.ts")) {
      continue;
    }
    results.push({ rel, full });
  }
  return results;
}

function buildStoreManifest(rawManifestText) {
  const manifest = JSON.parse(rawManifestText);
  if (Array.isArray(manifest.optional_host_permissions)) {
    manifest.optional_host_permissions = manifest.optional_host_permissions.filter(
      (origin) =>
        origin !== "http://localhost/*" && origin !== "http://127.0.0.1/*",
    );
  }
  if (manifest.content_security_policy?.extension_pages) {
    manifest.content_security_policy.extension_pages =
      manifest.content_security_policy.extension_pages
        .replace(/\s+http:\/\/localhost:\*/g, "")
        .replace(/\s+http:\/\/127\.0\.0\.1:\*/g, "");
  }
  return manifest;
}

const rawManifestText = fs.readFileSync(
  path.join(extDir, "manifest.json"),
  "utf8",
);
const storeManifest = buildStoreManifest(rawManifestText);
const version = storeManifest.version || "1.0.0";

const runtimeFiles = collectRuntimeFiles(extDir);
const zipEntries = runtimeFiles.map(({ rel, full }) => {
  const stat = fs.statSync(full);
  if (rel === "manifest.json") {
    return {
      name: rel,
      data: new TextEncoder().encode(
        `${JSON.stringify(storeManifest, null, 2)}\n`,
      ),
      modifiedAt: stat.mtime,
    };
  }
  return {
    name: rel,
    data: new Uint8Array(fs.readFileSync(full)),
    modifiedAt: stat.mtime,
  };
});

fs.mkdirSync(distDir, { recursive: true });
const outFile = path.join(distDir, `gateward-extension-v${version}.zip`);
const zipBytes = buildStoreZip(zipEntries);
fs.writeFileSync(outFile, zipBytes);

process.stdout.write(
  `Packaged ${zipEntries.length} extension runtime files -> ${path.relative(repoRoot, outFile)} (${zipBytes.byteLength} bytes)\n`,
);
