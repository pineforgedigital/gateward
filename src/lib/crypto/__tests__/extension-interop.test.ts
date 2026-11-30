import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  collectDecryptedBytes,
  decodeMasterTransferKey,
  decryptChunks,
  decryptMetadata,
  decryptTextSecret,
  encodeBase64Url,
  extractFileSlices,
  deriveTransferKeys as coreDeriveTransferKeys,
} from "@/lib/crypto";
import {
  buildBundleManifest as extBuildBundleManifest,
  buildSecretMetadata as extBuildSecretMetadata,
  buildSingleFileMetadata as extBuildSingleFileMetadata,
  calculateChunkCount as extCalculateChunkCount,
  deriveTransferKeys as extDeriveTransferKeys,
  encodeMasterTransferKey as extEncodeMasterTransferKey,
  encryptChunk as extEncryptChunk,
  encryptMetadata as extEncryptMetadata,
  fromBlobs as extFromBlobs,
  fromBytes as extFromBytes,
  generateMasterTransferKey as extGenerateMasterTransferKey,
  zeroBuffers as extZeroBuffers,
  zeroBytes as extZeroBytes,
} from "../../../../extensions/browser/crypto.js";

describe("M25B Browser Extension Wire Interoperability & MV3 Audit", () => {
  it("encrypts UTF-8 secrets (including 0-byte and multi-byte Unicode) compatible with core decryptors", async () => {
    const samples = [
      "",
      "sk_live_short_secret",
      "Zero-knowledge extension parity 🔐 — café € 2026\nLine 2",
    ];
    const encoder = new TextEncoder();

    for (const secret of samples) {
      const transferUuid = randomUUID();
      const mtk = extGenerateMasterTransferKey();
      const secretBytes = encoder.encode(secret);

      const extKeys = await extDeriveTransferKeys(mtk, transferUuid);
      const chunkCount = extCalculateChunkCount(secretBytes.byteLength);
      expect(chunkCount).toBe(1);

      const source = extFromBytes(secretBytes);
      const slice = await source.slice(0, secretBytes.byteLength);
      const encryptedChunk = await extEncryptChunk({
        plaintext: slice,
        payloadKey: extKeys.payloadKey,
        transferUuid,
        chunkIndex: 0,
        isLastChunk: true,
      });

      const metadata = extBuildSecretMetadata(secretBytes.byteLength);
      const encryptedMeta = await extEncryptMetadata(
        metadata,
        extKeys.metadataKey,
        transferUuid,
      );
      const fragmentKey = extEncodeMasterTransferKey(mtk);

      // Verify explicit RAM zeroization of sensitive input & MTK buffers
      extZeroBuffers([mtk, secretBytes]);
      expect(mtk.every((b) => b === 0)).toBe(true);
      expect(secretBytes.every((b) => b === 0)).toBe(true);

      // Core Gateward /d/[id] & CLI receive decryption path
      const coreMtk = decodeMasterTransferKey(fragmentKey);
      const coreKeys = await coreDeriveTransferKeys(coreMtk, transferUuid);
      const decryptedMeta = await decryptMetadata(
        encryptedMeta,
        coreKeys.metadataKey,
        transferUuid,
      );
      expect(decryptedMeta).toEqual({
        version: 1,
        kind: "secret",
        mimeType: "text/plain; charset=utf-8",
        originalSizeBytes: encoder.encode(secret).byteLength,
        chunkCount: 1,
        chunkSizeBytes: 5 * 1024 * 1024,
      });

      const decryptedSecret = await decryptTextSecret([encryptedChunk], {
        payloadKey: coreKeys.payloadKey,
        transferUuid,
        expectedChunkCount: decryptedMeta.chunkCount,
      });
      expect(decryptedSecret).toBe(secret);
    }
  });

  it("encrypts v1 single file with path-traversal filename sanitization compatible with core decryptors", async () => {
    const transferUuid = randomUUID();
    const mtk = extGenerateMasterTransferKey();
    const payload = new Uint8Array(4096);
    for (let i = 0; i < payload.length; i++) {
      payload[i] = (i * 31) & 0xff;
    }

    const fakeFile = new File([payload], "../../nested\\secret-report.pdf", {
      type: "application/pdf",
    });

    const extKeys = await extDeriveTransferKeys(mtk, transferUuid);
    const metadata = extBuildSingleFileMetadata(fakeFile);
    expect(metadata.filename).toBe("secret-report.pdf");

    const source = extFromBlobs([fakeFile]);
    const slice = await source.slice(0, source.size);
    const encryptedChunk = await extEncryptChunk({
      plaintext: slice,
      payloadKey: extKeys.payloadKey,
      transferUuid,
      chunkIndex: 0,
      isLastChunk: true,
    });
    const encryptedMeta = await extEncryptMetadata(
      metadata,
      extKeys.metadataKey,
      transferUuid,
    );
    const fragmentKey = extEncodeMasterTransferKey(mtk);
    extZeroBytes(mtk);

    const coreKeys = await coreDeriveTransferKeys(
      decodeMasterTransferKey(fragmentKey),
      transferUuid,
    );
    const decryptedMeta = await decryptMetadata(
      encryptedMeta,
      coreKeys.metadataKey,
      transferUuid,
    );
    expect(decryptedMeta.version).toBe(1);
    expect(decryptedMeta.kind).toBe("file");
    if (decryptedMeta.version === 1) {
      expect(decryptedMeta.filename).toBe("secret-report.pdf");
    }

    const decryptedBytes = await collectDecryptedBytes(
      decryptChunks([encryptedChunk], {
        payloadKey: coreKeys.payloadKey,
        transferUuid,
        expectedChunkCount: 1,
      }),
    );
    expect(encodeBase64Url(decryptedBytes)).toBe(encodeBase64Url(payload));
  });

  it("encrypts v2 multi-file bundles across chunk boundaries with duplicate name disambiguation", async () => {
    const transferUuid = randomUUID();
    const mtk = extGenerateMasterTransferKey();
    const customChunkSize = 1024;

    const bytesA = new Uint8Array(900).fill(0x41);
    const bytesB = new Uint8Array(700).fill(0x42);
    const bytesC = new Uint8Array(500).fill(0x43);

    const fileA = new File([bytesA], "notes.txt", { type: "text/plain" });
    const fileB = new File([bytesB], "dir/Notes.txt", { type: "text/plain" });
    const fileC = new File([bytesC], "archive.bin", {
      type: "application/octet-stream",
    });

    const manifest = extBuildBundleManifest(
      [fileA, fileB, fileC],
      customChunkSize,
    );
    expect(manifest.version).toBe(2);
    expect(manifest.kind).toBe("bundle");
    expect(manifest.chunkCount).toBe(3); // 2100 bytes across 1024-byte chunks
    expect(manifest.files.map((f) => f.name)).toEqual([
      "notes.txt",
      "Notes (2).txt",
      "archive.bin",
    ]);

    const extKeys = await extDeriveTransferKeys(mtk, transferUuid);
    const source = extFromBlobs([fileA, fileB, fileC]);
    const encryptedChunks: Uint8Array[] = [];

    for (let i = 0; i < manifest.chunkCount; i++) {
      const start = i * customChunkSize;
      const end = Math.min(start + customChunkSize, source.size);
      const slice = await source.slice(start, end);
      encryptedChunks.push(
        await extEncryptChunk({
          plaintext: slice,
          payloadKey: extKeys.payloadKey,
          transferUuid,
          chunkIndex: i,
          isLastChunk: i === manifest.chunkCount - 1,
        }),
      );
      extZeroBytes(slice);
    }

    const encryptedMeta = await extEncryptMetadata(
      manifest,
      extKeys.metadataKey,
      transferUuid,
    );
    const fragmentKey = extEncodeMasterTransferKey(mtk);
    extZeroBytes(mtk);

    const coreKeys = await coreDeriveTransferKeys(
      decodeMasterTransferKey(fragmentKey),
      transferUuid,
    );
    const decryptedMeta = await decryptMetadata(
      encryptedMeta,
      coreKeys.metadataKey,
      transferUuid,
    );
    expect(decryptedMeta.version).toBe(2);
    if (decryptedMeta.version !== 2) {
      throw new Error("Expected v2 bundle metadata.");
    }

    const decryptedChunks: Uint8Array<ArrayBuffer>[] = [];
    for await (const chunk of decryptChunks(encryptedChunks, {
      payloadKey: coreKeys.payloadKey,
      transferUuid,
      expectedChunkCount: decryptedMeta.chunkCount,
    })) {
      decryptedChunks.push(chunk.plaintext);
    }

    const expectedPayloads = [bytesA, bytesB, bytesC];
    decryptedMeta.files.forEach((entry, idx) => {
      const extracted = extractFileSlices(
        decryptedChunks,
        entry.byteOffset,
        entry.byteLength,
      );
      const merged = new Uint8Array(entry.byteLength);
      let cursor = 0;
      for (const part of extracted) {
        merged.set(part, cursor);
        cursor += part.byteLength;
      }
      expect(encodeBase64Url(merged)).toBe(
        encodeBase64Url(expectedPayloads[idx]!),
      );
    });
  });

  it("passes strict MV3 security, minimal-permissions, CSP, and storage hygiene audit", () => {
    const extDir = path.join(process.cwd(), "extensions", "browser");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(extDir, "manifest.json"), "utf8"),
    ) as {
      manifest_version: number;
      permissions: string[];
      host_permissions: string[];
      content_security_policy?: { extension_pages?: string };
      browser_specific_settings?: { gecko?: { id?: string } };
    };

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual([
      "storage",
      "contextMenus",
      "clipboardWrite",
    ]);
    expect(manifest.host_permissions).toEqual(["https://gateward.dev/*"]);
    expect(manifest.browser_specific_settings?.gecko?.id).toBe(
      "companion@gateward.dev",
    );

    const csp = manifest.content_security_policy?.extension_pages ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("object-src 'none'");

    const popupHtml = fs.readFileSync(path.join(extDir, "popup.html"), "utf8");
    expect(popupHtml).not.toMatch(/<script\b(?![^>]*\bsrc=)[^>]*>/i);
    expect(popupHtml).not.toMatch(/\sstyle\s*=/i);
    expect(popupHtml).not.toMatch(/\son[a-z]+\s*=/i);

    const jsFiles = fs
      .readdirSync(extDir)
      .filter((name) => name.endsWith(".js"));
    expect(jsFiles).toEqual(
      expect.arrayContaining([
        "api.js",
        "background.js",
        "crypto.js",
        "popup.js",
        "storage.js",
      ]),
    );

    for (const fileName of jsFiles) {
      const content = fs.readFileSync(path.join(extDir, fileName), "utf8");
      expect(content, `${fileName} contains eval`).not.toMatch(/\beval\s*\(/);
      expect(content, `${fileName} contains new Function`).not.toMatch(
        /\bnew\s+Function\b/,
      );
      expect(content, `${fileName} contains innerHTML`).not.toMatch(
        /\.innerHTML\b/,
      );
      expect(content, `${fileName} contains console.*`).not.toMatch(
        /\bconsole\.(log|info|warn|error|debug)\b/,
      );
      expect(content, `${fileName} contains localStorage/sessionStorage`).not.toMatch(
        /\b(localStorage|sessionStorage)\b/,
      );
      if (fileName !== "storage.js") {
        expect(
          content,
          `${fileName} touches storage.local directly`,
        ).not.toMatch(/\bstorage\.local\b/);
      }
    }

    const apiJs = fs.readFileSync(path.join(extDir, "api.js"), "utf8");
    expect(apiJs).toContain('credentials: "omit"');
  });
});
