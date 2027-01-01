import { open, stat } from "node:fs/promises";
import path from "node:path";
import { parseDropboxPublicUrl, type ParsedDropboxUploadCommand } from "@/cli/args";
import { resolveSendInputFiles } from "@/cli/files";
import { createCliProgressReporter } from "@/cli/progress";
import {
  buildBundleManifest,
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  type ChunkByteSource,
  decodeBase64Url,
  deriveTransferKeys,
  encodeBase64Url,
  encryptChunk,
  encryptMetadata,
  fromMultiSource,
  generateMasterTransferKey,
  type IntakeResponseEntry,
  MAX_INTAKE_VALUE_CHARS,
  sanitizeBundleFilename,
  type TransferMetadata,
  wrapMtkForRecipient,
  wrapMtkForRecipients,
  wrapQuorumSharesForRecipients,
} from "@/lib/crypto";
import type { DropboxIntakeField } from "@/lib/dropboxes/validation";
import {
  POW_CHALLENGE_HEADER,
  POW_NONCE_HEADER,
  type PowChallengeResponse,
  solvePowChallenge,
} from "@/lib/security/pow-shared";

interface PublicDropboxResponse {
  readonly id: string;
  readonly title: string;
  readonly is_team: boolean;
  readonly quorum_threshold: number | null;
  readonly max_size_bytes: number;
  readonly intake_schema: DropboxIntakeField[] | null;
  readonly expires_at: string;
  readonly owner_public_key: string | null;
  readonly owner_key_version: number | null;
  readonly recipients:
    | {
        readonly user_id: string;
        readonly public_key: string;
        readonly key_version?: number;
      }[]
    | null;
}

interface DropboxInitResponse {
  readonly transfer_uuid: string;
  readonly expires_at: string;
  readonly upload_urls: string[];
  readonly quorum_threshold?: number | null;
  readonly owner_key_version?: number | null;
  readonly recipients?: {
    readonly user_id: string;
    readonly public_key: string;
    readonly key_version?: number;
  }[];
}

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

async function solveRemotePowHeaders(
  origin: string,
): Promise<Record<string, string>> {
  const challengeRes = await fetch(
    `${origin}/api/security/pow-challenge?purpose=dropbox_init`,
    { method: "GET" },
  );
  if (!challengeRes.ok) {
    const errText = (await challengeRes.text()).slice(0, 500);
    throw new Error(
      `Failed to fetch Proof-of-Work challenge (HTTP ${challengeRes.status}): ${errText}`,
    );
  }
  const challengeData = (await challengeRes.json()) as PowChallengeResponse;
  if (challengeData.difficulty_bits <= 0) {
    return {};
  }
  const nonce = await solvePowChallenge(
    challengeData.challenge,
    challengeData.difficulty_bits,
  );
  return {
    [POW_CHALLENGE_HEADER]: challengeData.challenge,
    [POW_NONCE_HEADER]: nonce,
  };
}

/**
 * Encrypts files in 5 MiB chunks and submits them to a personal, team,
 * or M-of-N Shamir quorum Gateward Dropbox strictly client-side.
 */
export async function executeDropboxUploadCommand(
  cmd: ParsedDropboxUploadCommand,
): Promise<number> {
  const { origin, dropboxId } = parseDropboxPublicUrl(cmd.url);

  const infoRes = await fetch(`${origin}/api/dropboxes/${dropboxId}/public`, {
    method: "GET",
  });
  if (!infoRes.ok) {
    const errBody = (await infoRes.text()).slice(0, 500);
    throw new Error(
      `Dropbox is unavailable (HTTP ${infoRes.status}): ${errBody}`,
    );
  }
  const dropboxInfo = (await infoRes.json()) as PublicDropboxResponse;

  const intakeSchema = dropboxInfo.intake_schema ?? [];
  const schemaByKey = new Map(intakeSchema.map((f) => [f.key, f]));
  const intakeResponses: IntakeResponseEntry[] = [];

  for (const field of intakeSchema) {
    const rawVal = cmd.intake[field.key] ?? "";
    const trimmed = rawVal.trim();
    if (field.required && trimmed.length === 0) {
      throw new Error(
        `Missing required intake field "${field.key}" (${field.label}). Pass --intake ${field.key}=<value>.`,
      );
    }
    if (trimmed.length > MAX_INTAKE_VALUE_CHARS) {
      throw new Error(
        `Intake field "${field.key}" exceeds ${MAX_INTAKE_VALUE_CHARS} characters.`,
      );
    }
    if (trimmed.length > 0) {
      intakeResponses.push({
        key: field.key,
        label: field.label,
        value: trimmed,
      });
    }
  }

  for (const providedKey of Object.keys(cmd.intake)) {
    if (!schemaByKey.has(providedKey)) {
      throw new Error(
        `Unknown --intake field "${providedKey}" for this dropbox.`,
      );
    }
  }

  const openedFiles: Awaited<ReturnType<typeof createFileHandleChunkSource>>[] =
    [];
  const mtk = generateMasterTransferKey();

  try {
    const resolved = await resolveSendInputFiles(cmd.files, {
      maxTotalBytes: dropboxInfo.max_size_bytes,
    });
    for (const target of resolved.files) {
      openedFiles.push(
        await createFileHandleChunkSource(
          target.absolutePath,
          target.bundleName,
        ),
      );
    }

    const totalSizeBytes = resolved.totalBytes;

    let chunkSource: ChunkByteSource;
    let metadata: TransferMetadata;
    if (openedFiles.length === 1) {
      const single = openedFiles[0]!;
      const chunkCount = calculateChunkCount(single.size, CHUNK_SIZE_BYTES);
      chunkSource = single.source;
      metadata = {
        version: 1,
        kind: "file",
        filename: sanitizeBundleFilename(single.name),
        mimeType: "application/octet-stream",
        originalSizeBytes: single.size,
        chunkCount,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
        ...(intakeResponses.length > 0 ? { intakeResponses } : {}),
      };
    } else {
      const bundle = buildBundleManifest(
        openedFiles.map((entry) => ({
          name: entry.name,
          size: entry.size,
        })),
        CHUNK_SIZE_BYTES,
      );
      chunkSource = fromMultiSource(openedFiles.map((entry) => entry.source));
      metadata = {
        ...bundle,
        ...(intakeResponses.length > 0 ? { intakeResponses } : {}),
      };
    }

    const powHeaders = await solveRemotePowHeaders(origin);
    const initRes = await fetch(`${origin}/api/dropboxes/${dropboxId}/init`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...powHeaders,
      },
      body: JSON.stringify({
        chunk_count: metadata.chunkCount,
        total_size_bytes: totalSizeBytes,
      }),
    });

    if (!initRes.ok) {
      const errBody = (await initRes.text()).slice(0, 500);
      throw new Error(
        `Dropbox upload init failed (HTTP ${initRes.status}): ${errBody}`,
      );
    }

    const initData = (await initRes.json()) as DropboxInitResponse;
    if (initData.upload_urls.length !== metadata.chunkCount) {
      throw new Error("Server returned unexpected upload URL count.");
    }

    const transferKeys = await deriveTransferKeys(mtk, initData.transfer_uuid);
    const effectiveQuorum =
      initData.quorum_threshold ?? dropboxInfo.quorum_threshold ?? null;

    let personalWrap: Awaited<ReturnType<typeof wrapMtkForRecipient>> | null =
      null;
    let teamEnvelopes:
      | Awaited<ReturnType<typeof wrapMtkForRecipients>>
      | null = null;
    let quorumEnvelopes:
      | Awaited<ReturnType<typeof wrapQuorumSharesForRecipients>>
      | null = null;

    if (dropboxInfo.is_team) {
      const rawRecipients =
        initData.recipients && initData.recipients.length > 0
          ? initData.recipients
          : (dropboxInfo.recipients ?? []);
      const recipients = rawRecipients.map((r) => ({
        userId: r.user_id,
        publicKey: decodeBase64Url(r.public_key),
        ...(r.key_version !== undefined ? { keyVersion: r.key_version } : {}),
      }));
      if (effectiveQuorum !== null && effectiveQuorum >= 2) {
        quorumEnvelopes = await wrapQuorumSharesForRecipients(
          mtk,
          recipients,
          effectiveQuorum,
          initData.transfer_uuid,
        );
      } else {
        teamEnvelopes = await wrapMtkForRecipients(
          mtk,
          recipients,
          initData.transfer_uuid,
        );
      }
    } else {
      if (!dropboxInfo.owner_public_key) {
        throw new Error("Dropbox owner public key is missing.");
      }
      personalWrap = await wrapMtkForRecipient(
        mtk,
        decodeBase64Url(dropboxInfo.owner_public_key),
        initData.transfer_uuid,
      );
    }

    const progress = createCliProgressReporter({
      action: "Uploading",
      enabled: !cmd.json && Boolean(process.stderr.isTTY),
      totalChunks: metadata.chunkCount,
      totalBytes: totalSizeBytes,
    });

    if (chunkSource.size === 0) {
      const encrypted = await encryptChunk({
        plaintext: new Uint8Array(0),
        payloadKey: transferKeys.payloadKey,
        transferUuid: initData.transfer_uuid,
        chunkIndex: 0,
        isLastChunk: true,
      });
      await uploadChunkWithRetry(initData.upload_urls[0]!, encrypted);
      progress.update(1, 0);
    } else {
      for (let chunkIndex = 0; chunkIndex < metadata.chunkCount; chunkIndex++) {
        const start = chunkIndex * CHUNK_SIZE_BYTES;
        const end = Math.min(start + CHUNK_SIZE_BYTES, chunkSource.size);
        const slice = await chunkSource.slice(start, end);
        try {
          const encrypted = await encryptChunk({
            plaintext: slice,
            payloadKey: transferKeys.payloadKey,
            transferUuid: initData.transfer_uuid,
            chunkIndex,
            isLastChunk: chunkIndex === metadata.chunkCount - 1,
          });
          await uploadChunkWithRetry(initData.upload_urls[chunkIndex]!, encrypted);
          progress.update(chunkIndex + 1, end);
        } finally {
          slice.fill(0);
        }
      }
    }
    progress.finish("Uploaded");

    const encryptedMetadata = await encryptMetadata(
      metadata,
      transferKeys.metadataKey,
      initData.transfer_uuid,
    );

    const resolvedOwnerVersion =
      initData.owner_key_version ?? dropboxInfo.owner_key_version ?? undefined;

    const completeRes = await fetch(
      `${origin}/api/dropboxes/${dropboxId}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transfer_uuid: initData.transfer_uuid,
          ...(quorumEnvelopes
            ? {
                recipient_envelopes: quorumEnvelopes.map((env) => ({
                  user_id: env.userId,
                  share_index: env.shareIndex,
                  ...(env.keyVersion !== undefined
                    ? { recipient_key_version: env.keyVersion }
                    : {}),
                  ephemeral_public_key: encodeBase64Url(env.ephemeralPublicKey),
                  wrapped_mtk: encodeBase64Url(env.wrappedShare),
                })),
              }
            : teamEnvelopes
              ? {
                  recipient_envelopes: teamEnvelopes.map((env) => ({
                    user_id: env.userId,
                    ...(env.keyVersion !== undefined
                      ? { recipient_key_version: env.keyVersion }
                      : {}),
                    ephemeral_public_key: encodeBase64Url(
                      env.ephemeralPublicKey,
                    ),
                    wrapped_mtk: encodeBase64Url(env.wrappedMtk),
                  })),
                }
              : {
                  ephemeral_public_key: encodeBase64Url(
                    personalWrap!.ephemeralPublicKey,
                  ),
                  wrapped_mtk: encodeBase64Url(personalWrap!.wrappedMtk),
                  ...(resolvedOwnerVersion !== undefined
                    ? { recipient_key_version: resolvedOwnerVersion }
                    : {}),
                }),
          encrypted_metadata: encodeBase64Url(encryptedMetadata),
        }),
      },
    );

    if (!completeRes.ok) {
      const errBody = (await completeRes.text()).slice(0, 500);
      throw new Error(
        `Dropbox completion failed (HTTP ${completeRes.status}): ${errBody}`,
      );
    }

    const completeJson = (await completeRes.json()) as {
      transfer_uuid: string;
      status: string;
      expires_at: string;
    };

    if (cmd.json) {
      process.stdout.write(
        `${JSON.stringify({
          dropbox_id: dropboxId,
          transfer_uuid: completeJson.transfer_uuid,
          status: completeJson.status,
          expires_at: completeJson.expires_at,
          is_team: dropboxInfo.is_team,
          quorum_threshold: effectiveQuorum,
          intake_count: intakeResponses.length,
        })}\n`,
      );
    } else {
      process.stdout.write(
        `Delivered to dropbox ${dropboxId} -> transfer ${completeJson.transfer_uuid} (expires ${completeJson.expires_at})\n`,
      );
    }

    return 0;
  } finally {
    mtk.fill(0);
    await Promise.all(openedFiles.map((entry) => entry.close()));
  }
}
