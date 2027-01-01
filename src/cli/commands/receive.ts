import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open } from "node:fs/promises";
import path from "node:path";
import { type ParsedReceiveCommand, parseTransferMagicUrl } from "@/cli/args";
import { createCliProgressReporter } from "@/cli/progress";
import {
  decodeBase64Url,
  decodeMasterTransferKey,
  decryptChunk,
  decryptMetadata,
  deriveSplitPinKeys,
  deriveTransferKeys,
  normalizeTransferFiles,
  sanitizeBundleFilename,
} from "@/lib/crypto";

function resolveSafeOutputPath(outDir: string, rawFilename: string): string {
  const safeName = sanitizeBundleFilename(rawFilename);
  const resolvedBase = path.resolve(outDir);
  const resolvedTarget = path.resolve(resolvedBase, safeName);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (
    !rel ||
    rel.startsWith("..") ||
    path.isAbsolute(rel)
  ) {
    throw new Error(`Refusing unsafe output file path: ${rawFilename}`);
  }
  return resolvedTarget;
}

/**
 * Splits `#<MTK>` strictly locally, fetches encrypted chunks, decrypts them sequentially,
 * confirms Burn-After-View completion when needed, and writes strictly inside `--out <dir>` or stdout.
 */
export async function executeReceiveCommand(
  cmd: ParsedReceiveCommand,
): Promise<number> {
  const { origin, transferUuid, fragmentKey } = parseTransferMagicUrl(cmd.url);
  const mtk = decodeMasterTransferKey(fragmentKey);
  let pinKeyCopy: Uint8Array | undefined;

  try {
    const infoRes = await fetch(
      `${origin}/api/transfers/${transferUuid}/info`,
    );
    if (!infoRes.ok) {
      throw new Error(
        `Transfer is unavailable or expired (HTTP ${infoRes.status}).`,
      );
    }
    const info = (await infoRes.json()) as {
      available: boolean;
      burn_after_view: boolean;
      embargoed?: boolean;
      available_at?: string | null;
      delivery_mode: "magic_link" | "split_key_email";
      pin_required: boolean;
      pin_salt: string | null;
    };

    if (info.embargoed && info.available_at) {
      throw new Error(
        `Transfer is embargoed until ${info.available_at} and cannot be revealed yet.`,
      );
    }

    if (info.delivery_mode === "split_key_email") {
      throw new Error(
        "Split-Key Email transfers require interactive email OTP in the web reveal view.",
      );
    }

    let pinAuthVerifierB64u: string | undefined;
    if (info.pin_required) {
      if (!cmd.pin) {
        throw new Error(
          "This transfer is PIN-protected. Re-run with --pin <PIN>.",
        );
      }
      if (!info.pin_salt) {
        throw new Error("Server omitted PIN salt for PIN-protected transfer.");
      }
      const splitPin = await deriveSplitPinKeys(
        cmd.pin,
        decodeBase64Url(info.pin_salt),
      );
      try {
        pinAuthVerifierB64u = encodeB64UrlSafe(splitPin.pinAuthVerifier);
      } finally {
        splitPin.pinAuthVerifier.fill(0);
      }
      pinKeyCopy = splitPin.pinKey;
    }

    const revealRes = await fetch(
      `${origin}/api/transfers/${transferUuid}/reveal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          pinAuthVerifierB64u ? { pin_auth_verifier: pinAuthVerifierB64u } : {},
        ),
      },
    );

    if (!revealRes.ok) {
      const errBody = await revealRes.text();
      throw new Error(
        `Failed to reveal transfer (HTTP ${revealRes.status}): ${errBody}`,
      );
    }

    const revealData = (await revealRes.json()) as {
      encrypted_metadata: string;
      chunk_count: number;
      burn_after_view: boolean;
      is_final_download?: boolean;
      burn_token?: string;
      download_urls: string[];
    };

    const keys = await deriveTransferKeys(mtk, transferUuid, pinKeyCopy);
    const metadata = await decryptMetadata(
      decodeBase64Url(revealData.encrypted_metadata),
      keys.metadataKey,
      transferUuid,
    );

    const writeToStdout =
      cmd.stdout ||
      (metadata.version === 1 &&
        metadata.kind === "secret" &&
        cmd.outDir === null);

    if (writeToStdout) {
      for (let i = 0; i < revealData.chunk_count; i++) {
        const chunkRes = await fetch(revealData.download_urls[i]!);
        if (!chunkRes.ok) {
          throw new Error(`Chunk ${i} download failed (HTTP ${chunkRes.status}).`);
        }
        const cipherBytes = new Uint8Array(await chunkRes.arrayBuffer());
        const plain = await decryptChunk({
          ciphertext: cipherBytes,
          payloadKey: keys.payloadKey,
          transferUuid,
          chunkIndex: i,
          isLastChunk: i === revealData.chunk_count - 1,
        });
        process.stdout.write(plain);
        plain.fill(0);
      }
      if (metadata.version === 1 && metadata.kind === "secret" && !cmd.stdout) {
        process.stdout.write("\n");
      }
    } else {
      const outDir = path.resolve(cmd.outDir ?? ".");
      await mkdir(outDir, { recursive: true });
      const fileEntries =
        metadata.version === 1 && metadata.kind === "secret"
          ? [
              {
                name: `gateward-secret-${transferUuid.slice(0, 8)}.txt`,
                mimeType: metadata.mimeType,
                size: metadata.originalSizeBytes,
                byteOffset: 0,
                byteLength: metadata.originalSizeBytes,
              },
            ]
          : normalizeTransferFiles(metadata);

      const handles = await Promise.all(
        fileEntries.map(async (entry) => {
          const safePath = resolveSafeOutputPath(outDir, entry.name);
          const existing = await lstat(safePath).catch((err: NodeJS.ErrnoException) =>
            err?.code === "ENOENT" ? null : Promise.reject(err),
          );
          if (existing?.isSymbolicLink()) {
            throw new Error(
              `Refusing to write through symbolic link: ${safePath}`,
            );
          }
          const openFlags =
            process.platform === "win32"
              ? "w"
              : fsConstants.O_WRONLY |
                fsConstants.O_CREAT |
                fsConstants.O_TRUNC |
                fsConstants.O_NOFOLLOW;
          const fh = await open(safePath, openFlags, 0o600);
          return {
            entry,
            safePath,
            fh,
            endOffset: entry.byteOffset + entry.byteLength,
          };
        }),
      );

      const progress = createCliProgressReporter({
        action: "Downloading",
        enabled: !writeToStdout && Boolean(process.stderr.isTTY),
        totalChunks: revealData.chunk_count,
        totalBytes: metadata.originalSizeBytes,
      });

      try {
        let streamCursor = 0;
        for (let i = 0; i < revealData.chunk_count; i++) {
          const chunkRes = await fetch(revealData.download_urls[i]!);
          if (!chunkRes.ok) {
            throw new Error(
              `Chunk ${i} download failed (HTTP ${chunkRes.status}).`,
            );
          }
          const cipherBytes = new Uint8Array(await chunkRes.arrayBuffer());
          const plain = await decryptChunk({
            ciphertext: cipherBytes,
            payloadKey: keys.payloadKey,
            transferUuid,
            chunkIndex: i,
            isLastChunk: i === revealData.chunk_count - 1,
          });

          const chunkStart = streamCursor;
          const chunkEnd = streamCursor + plain.byteLength;
          streamCursor = chunkEnd;

          for (const target of handles) {
            if (target.endOffset <= chunkStart) continue;
            if (target.entry.byteOffset >= chunkEnd) break;
            const localStart = Math.max(0, target.entry.byteOffset - chunkStart);
            const localEnd = Math.min(plain.byteLength, target.endOffset - chunkStart);
            if (localEnd > localStart) {
              await target.fh.write(plain.subarray(localStart, localEnd));
            }
          }
          plain.fill(0);
          progress.update(i + 1, streamCursor);
        }
        progress.finish("Downloaded");
      } finally {
        await Promise.all(handles.map((h) => h.fh.close().catch(() => undefined)));
      }

      for (const h of handles) {
        process.stdout.write(`${h.safePath}\n`);
      }
    }

    if (
      (revealData.is_final_download === true ||
        (revealData.is_final_download === undefined &&
          revealData.burn_after_view)) &&
      revealData.burn_token
    ) {
      const confirmRes = await fetch(
        `${origin}/api/transfers/${transferUuid}/confirm-burn`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ burn_token: revealData.burn_token }),
        },
      ).catch(() => null);
      if (!confirmRes || !confirmRes.ok) {
        process.stderr.write(
          `Warning: Burn confirmation failed${confirmRes ? ` (HTTP ${confirmRes.status})` : " (network error)"}. Server will purge after the grace window.\n`,
        );
      }
    }

    return 0;
  } finally {
    mtk.fill(0);
    if (pinKeyCopy) {
      pinKeyCopy.fill(0);
    }
  }
}

function encodeB64UrlSafe(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}
