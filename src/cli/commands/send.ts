import { open, stat } from "node:fs/promises";
import path from "node:path";
import { resolveCliServerOrigin, type ParsedSendCommand } from "@/cli/args";
import { resolveSendInputFiles } from "@/cli/files";
import { createCliProgressReporter } from "@/cli/progress";
import {
  buildBundleManifest,
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  type ChunkByteSource,
  deriveSplitPinKeys,
  deriveTransferKeys,
  encodeBase64Url,
  encodeMasterTransferKey,
  encryptChunk,
  encryptMetadata,
  fromBytes,
  fromMultiSource,
  generateMasterTransferKey,
  generatePinSalt,
  sanitizeBundleFilename,
  type TransferMetadata,
} from "@/lib/crypto";

async function createFileHandleChunkSource(
  filePath: string,
  bundleName?: string,
): Promise<{
  source: ChunkByteSource;
  close: () => Promise<void>;
  name: string;
  size: number;
}> {
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile()) {
    throw new Error(`Not a regular file: ${filePath}`);
  }
  const handle = await open(filePath, "r");
  const size = fileInfo.size;

  return {
    name: bundleName ?? path.basename(filePath),
    size,
    source: {
      size,
      async slice(start: number, end: number): Promise<Uint8Array> {
        const length = Math.max(0, end - start);
        if (length === 0) {
          return new Uint8Array(0);
        }
        const buffer = Buffer.alloc(length);
        let offset = 0;
        while (offset < length) {
          const { bytesRead } = await handle.read(
            buffer,
            offset,
            length - offset,
            start + offset,
          );
          if (bytesRead === 0) {
            break;
          }
          offset += bytesRead;
        }
        return new Uint8Array(buffer.subarray(0, offset));
      },
    },
    close: () => handle.close().catch(() => undefined),
  };
}

async function readStdinBytes(): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const part of process.stdin) {
    chunks.push(Buffer.isBuffer(part) ? part : Buffer.from(part));
  }
  const combined = new Uint8Array(Buffer.concat(chunks));
  for (const chunk of chunks) {
    chunk.fill(0);
  }
  return combined;
}

async function uploadChunkWithRetry(
  url: string,
  wireBytes: Uint8Array,
): Promise<void> {
  const maxAttempts = 3;
  const nonRetryableStatuses = new Set([400, 401, 403, 404, 413]);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const bodyCopy = new Uint8Array(wireBytes);
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: bodyCopy,
    });
    if (res.ok) {
      return;
    }
    if (nonRetryableStatuses.has(res.status) || attempt === maxAttempts) {
      throw new Error(`Chunk PUT failed with HTTP ${res.status}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
  }
}

/**
 * Encrypts stdin or files in 5 MiB chunks strictly in Node RAM and creates a Gateward magic link.
 */
export async function executeSendCommand(
  cmd: ParsedSendCommand,
): Promise<number> {
  const apiKey =
    cmd.apiKey || process.env.GATEWARD_API_KEY?.trim() || "";
  if (!apiKey) {
    throw new Error(
      "API key is required. Pass --api-key <gw_live_...> or set GATEWARD_API_KEY.",
    );
  }

  const serverOrigin = resolveCliServerOrigin(cmd.serverUrl);

  const openedFiles: Awaited<ReturnType<typeof createFileHandleChunkSource>>[] =
    [];
  const mtk = generateMasterTransferKey();
  let pinKeyCopy: Uint8Array | undefined;
  let stdinBytes: Uint8Array | null = null;

  try {
    let chunkSource: ChunkByteSource;
    let totalSizeBytes: number;
    let chunkCount: number;
    let metadata: TransferMetadata;

    if (cmd.files.length === 0 || cmd.stdin) {
      stdinBytes = await readStdinBytes();
      totalSizeBytes = stdinBytes.byteLength;
      chunkCount = calculateChunkCount(totalSizeBytes, CHUNK_SIZE_BYTES);
      chunkSource = fromBytes(stdinBytes);
      metadata = {
        version: 1,
        kind: "secret",
        mimeType: "text/plain; charset=utf-8",
        originalSizeBytes: totalSizeBytes,
        chunkCount,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
      };
    } else {
      const resolved = await resolveSendInputFiles(cmd.files);
      if (resolved.files.length === 1) {
        const target = resolved.files[0]!;
        const opened = await createFileHandleChunkSource(
          target.absolutePath,
          target.bundleName,
        );
        openedFiles.push(opened);
        totalSizeBytes = opened.size;
        chunkCount = calculateChunkCount(totalSizeBytes, CHUNK_SIZE_BYTES);
        chunkSource = opened.source;
        metadata = {
          version: 1,
          kind: "file",
          filename: sanitizeBundleFilename(opened.name),
          mimeType: "application/octet-stream",
          originalSizeBytes: totalSizeBytes,
          chunkCount,
          chunkSizeBytes: CHUNK_SIZE_BYTES,
        };
      } else {
        for (const target of resolved.files) {
          openedFiles.push(
            await createFileHandleChunkSource(
              target.absolutePath,
              target.bundleName,
            ),
          );
        }
        const bundle = buildBundleManifest(
          openedFiles.map((entry) => ({
            name: entry.name,
            size: entry.size,
          })),
          CHUNK_SIZE_BYTES,
        );
        totalSizeBytes = bundle.originalSizeBytes;
        chunkCount = bundle.chunkCount;
        chunkSource = fromMultiSource(openedFiles.map((entry) => entry.source));
        metadata = bundle;
      }
    }

    let pinSaltB64u: string | undefined;
    let pinAuthVerifierB64u: string | undefined;
    if (cmd.pin) {
      const pinSalt = generatePinSalt();
      const splitPin = await deriveSplitPinKeys(cmd.pin, pinSalt);
      try {
        pinSaltB64u = encodeBase64Url(pinSalt);
        pinAuthVerifierB64u = encodeBase64Url(splitPin.pinAuthVerifier);
      } finally {
        splitPin.pinAuthVerifier.fill(0);
      }
      pinKeyCopy = splitPin.pinKey;
    }

    const initRes = await fetch(`${serverOrigin}/api/transfers/init`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        chunk_count: chunkCount,
        total_size_bytes: totalSizeBytes,
        ttl_seconds: cmd.ttlSeconds,
        burn_after_view: cmd.burn,
        ...(cmd.maxDownloads !== null
          ? { max_downloads: cmd.maxDownloads }
          : {}),
        ...(cmd.availableAt !== null
          ? { available_at: cmd.availableAt }
          : {}),
        delivery_mode: "magic_link",
        ...(pinSaltB64u && pinAuthVerifierB64u
          ? {
              pin_salt: pinSaltB64u,
              pin_auth_verifier: pinAuthVerifierB64u,
            }
          : {}),
      }),
    });

    if (!initRes.ok) {
      const errBody = (await initRes.text()).slice(0, 500);
      throw new Error(
        `Transfer initialization failed (HTTP ${initRes.status}): ${errBody}`,
      );
    }

    const initJson = (await initRes.json()) as {
      transfer_uuid: string;
      expires_at: string;
      upload_urls: string[];
    };

    const keys = await deriveTransferKeys(
      mtk,
      initJson.transfer_uuid,
      pinKeyCopy,
    );

    const progress = createCliProgressReporter({
      action: "Uploading",
      enabled: !cmd.json && Boolean(process.stderr.isTTY),
      totalChunks: chunkCount,
      totalBytes: totalSizeBytes,
    });

    if (chunkSource.size === 0) {
      const encrypted = await encryptChunk({
        plaintext: new Uint8Array(0),
        payloadKey: keys.payloadKey,
        transferUuid: initJson.transfer_uuid,
        chunkIndex: 0,
        isLastChunk: true,
      });
      await uploadChunkWithRetry(initJson.upload_urls[0]!, encrypted);
      progress.update(1, 0);
    } else {
      for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
        const start = chunkIndex * CHUNK_SIZE_BYTES;
        const end = Math.min(start + CHUNK_SIZE_BYTES, chunkSource.size);
        const slice = await chunkSource.slice(start, end);
        let encrypted: Uint8Array;
        try {
          encrypted = await encryptChunk({
            plaintext: slice,
            payloadKey: keys.payloadKey,
            transferUuid: initJson.transfer_uuid,
            chunkIndex,
            isLastChunk: chunkIndex === chunkCount - 1,
          });
        } finally {
          slice.fill(0);
        }
        await uploadChunkWithRetry(initJson.upload_urls[chunkIndex]!, encrypted);
        progress.update(chunkIndex + 1, end);
      }
    }
    progress.finish("Uploaded");

    const encryptedMetadata = await encryptMetadata(
      metadata,
      keys.metadataKey,
      initJson.transfer_uuid,
    );

    const completeRes = await fetch(
      `${serverOrigin}/api/transfers/${initJson.transfer_uuid}/complete`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          encrypted_metadata: encodeBase64Url(encryptedMetadata),
        }),
      },
    );

    if (!completeRes.ok) {
      const errBody = (await completeRes.text()).slice(0, 500);
      throw new Error(
        `Transfer completion failed (HTTP ${completeRes.status}): ${errBody}`,
      );
    }

    const magicUrl = `${serverOrigin}/d/${initJson.transfer_uuid}#${encodeMasterTransferKey(mtk)}`;
    if (cmd.json) {
      process.stdout.write(
        `${JSON.stringify({
          transfer_uuid: initJson.transfer_uuid,
          expires_at: initJson.expires_at,
          burn_after_view: cmd.burn,
          max_downloads: cmd.maxDownloads,
          available_at: cmd.availableAt,
          pin_protected: Boolean(cmd.pin),
          url: magicUrl,
        })}\n`,
      );
    } else {
      process.stdout.write(`${magicUrl}\n`);
    }

    return 0;
  } finally {
    mtk.fill(0);
    if (pinKeyCopy) {
      pinKeyCopy.fill(0);
    }
    if (stdinBytes) {
      stdinBytes.fill(0);
    }
    await Promise.all(openedFiles.map((entry) => entry.close()));
  }
}
