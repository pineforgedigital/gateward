import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { PoolClient, QueryResultRow } from "pg";
import { query } from "@/lib/db";
import {
  createPinnedHttpAgents,
  validateByosStorageTarget,
  type ResolvedIpRecord,
} from "@/lib/security/ssrf";
import { decryptByosCredential } from "@/lib/storage/byos-crypto";
import { expectedChunkCiphertextBytes } from "@/lib/storage/verify-chunks";

export const PRESIGNED_PUT_EXPIRES_SECONDS = 600; // 10 minutes
export const PRESIGNED_GET_EXPIRES_SECONDS = 300; // 5 minutes base
export const MAX_S3_LIST_PAGES = 100;

const DELETE_BATCH_LIMIT = 1000;

export interface StoredChunkInfo {
  readonly chunkIndex: number;
  readonly key: string;
  readonly sizeBytes: number;
  readonly etag: string | null;
}

interface StorageConfig {
  internalEndpoint: string;
  publicEndpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

declare global {
  var __gatewardS3Internal: S3Client | undefined;
  var __gatewardS3Presign: S3Client | undefined;
}

function getStorageConfig(): StorageConfig {
  const isProd = process.env.NODE_ENV === "production";

  const internalEndpoint =
    process.env.S3_ENDPOINT?.trim() || (isProd ? "" : "http://localhost:9000");
  const publicEndpoint =
    process.env.S3_PUBLIC_ENDPOINT?.trim() || internalEndpoint;
  const region = process.env.S3_REGION?.trim() || (isProd ? "" : "us-east-1");
  const bucket =
    process.env.S3_BUCKET?.trim() || (isProd ? "" : "gateward-transfers");
  const accessKeyId =
    process.env.S3_ACCESS_KEY_ID?.trim() || (isProd ? "" : "gateward_minio");
  const secretAccessKey =
    process.env.S3_SECRET_ACCESS_KEY?.trim() ||
    (isProd ? "" : "gateward_minio_dev_password");

  const forcePathStyleRaw = process.env.S3_FORCE_PATH_STYLE?.trim();
  const forcePathStyle =
    forcePathStyleRaw !== undefined
      ? forcePathStyleRaw === "true"
      : !isProd;

  if (
    !internalEndpoint ||
    !publicEndpoint ||
    !region ||
    !bucket ||
    !accessKeyId ||
    !secretAccessKey
  ) {
    throw new Error(
      "S3 storage environment variables (S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY) are required in production.",
    );
  }

  return {
    internalEndpoint,
    publicEndpoint,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle,
  };
}

function createS3Client(
  endpoint: string,
  config: StorageConfig,
  pinnedHosts?: ReadonlyMap<string, readonly ResolvedIpRecord[]>,
): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    requestHandler: {
      ...(pinnedHosts ? createPinnedHttpAgents(pinnedHosts) : {}),
      connectionTimeout: 5_000,
      requestTimeout: 15_000,
    },
    // Avoid injecting SDK CRC32 checksum headers into browser presigned PUT URLs.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

function getInternalS3Client(config: StorageConfig): S3Client {
  if (!globalThis.__gatewardS3Internal) {
    globalThis.__gatewardS3Internal = createS3Client(
      config.internalEndpoint,
      config,
    );
  }
  return globalThis.__gatewardS3Internal;
}

function getPresignS3Client(config: StorageConfig): S3Client {
  if (!globalThis.__gatewardS3Presign) {
    globalThis.__gatewardS3Presign = createS3Client(
      config.publicEndpoint,
      config,
    );
  }
  return globalThis.__gatewardS3Presign;
}

interface OrgStorageRow {
  endpoint: string;
  region: string;
  bucket: string;
  force_path_style: boolean;
  encrypted_access_key_id: Buffer;
  encrypted_secret_access_key: Buffer;
}

export interface ResolvedStorageBackend {
  readonly config: StorageConfig;
  readonly internalClient: S3Client;
  readonly presignClient: S3Client;
}

/**
 * Returns `organizationId` if that org has an active BYOS S3/R2 storage config, else `null`.
 */
export async function getEnabledByosOrgId(
  organizationId: string | null | undefined,
  client?: Pick<PoolClient, "query">,
): Promise<string | null> {
  if (!organizationId) {
    return null;
  }
  const runQuery = client
    ? <T extends QueryResultRow>(text: string, params?: readonly unknown[]) =>
        client.query<T>(text, params ? [...params] : undefined)
    : query;
  const res = await runQuery<{ organization_id: string }>(
    `SELECT organization_id
     FROM org_storage_configs
     WHERE organization_id = $1
       AND enabled = TRUE
     LIMIT 1`,
    [organizationId],
  );
  return res.rows[0]?.organization_id ?? null;
}

/**
 * Resolves either Gateward's default S3/MinIO storage backend or an organization's
 * envelope-encrypted BYOS S3/R2 bucket when `storageOrgId` is set.
 */
export async function resolveStorageBackend(
  storageOrgId?: string | null,
): Promise<ResolvedStorageBackend> {
  if (!storageOrgId) {
    const config = getStorageConfig();
    return {
      config,
      internalClient: getInternalS3Client(config),
      presignClient: getPresignS3Client(config),
    };
  }

  const res = await query<OrgStorageRow>(
    `SELECT
       endpoint,
       region,
       bucket,
       force_path_style,
       encrypted_access_key_id,
       encrypted_secret_access_key
     FROM org_storage_configs
     WHERE organization_id = $1
     LIMIT 1`,
    [storageOrgId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error(
      `BYOS storage configuration missing for organization ${storageOrgId}.`,
    );
  }

  const [accessKeyId, secretAccessKey] = await Promise.all([
    decryptByosCredential(
      storageOrgId,
      "access_key_id",
      new Uint8Array(row.encrypted_access_key_id),
    ),
    decryptByosCredential(
      storageOrgId,
      "secret_access_key",
      new Uint8Array(row.encrypted_secret_access_key),
    ),
  ]);

  const byosSsrf = await validateByosStorageTarget({
    endpoint: row.endpoint,
    bucket: row.bucket,
    forcePathStyle: row.force_path_style,
  });
  if (!byosSsrf.ok) {
    throw new Error(`BYOS storage endpoint blocked: ${byosSsrf.error}`);
  }

  const normalizedEndpoint = byosSsrf.normalizedEndpoint;
  const config: StorageConfig = {
    internalEndpoint: normalizedEndpoint,
    publicEndpoint: normalizedEndpoint,
    region: row.region,
    bucket: row.bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle: row.force_path_style,
  };
  const internalClient = createS3Client(
    normalizedEndpoint,
    config,
    byosSsrf.hostRecords,
  );
  const presignClient = createS3Client(normalizedEndpoint, config);
  return {
    config,
    internalClient,
    presignClient,
  };
}

/**
 * Resolves the storage backend and destroys ephemeral per-request BYOS `S3Client`
 * instances in `finally` so sockets/agents never leak.
 */
async function withStorageBackend<T>(
  storageOrgId: string | null | undefined,
  fn: (backend: ResolvedStorageBackend) => Promise<T>,
): Promise<T> {
  const backend = await resolveStorageBackend(storageOrgId);
  try {
    return await fn(backend);
  } finally {
    if (storageOrgId) {
      backend.internalClient.destroy();
      backend.presignClient.destroy();
    }
  }
}

/**
 * Verifies read/list connectivity against a BYOS S3/R2 bucket using HeadBucket + ListObjectsV2.
 */
export async function testByosConnection(params: {
  endpoint: string;
  region: string;
  bucket: string;
  forcePathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}): Promise<{ ok: true; latencyMs: number }> {
  const byosSsrf = await validateByosStorageTarget({
    endpoint: params.endpoint,
    bucket: params.bucket,
    forcePathStyle: params.forcePathStyle,
  });
  if (!byosSsrf.ok) {
    throw new Error(byosSsrf.error);
  }

  const endpoint = byosSsrf.normalizedEndpoint;
  const client = createS3Client(
    endpoint,
    {
      internalEndpoint: endpoint,
      publicEndpoint: endpoint,
      region: params.region,
      bucket: params.bucket,
      accessKeyId: params.accessKeyId,
      secretAccessKey: params.secretAccessKey,
      forcePathStyle: params.forcePathStyle,
    },
    byosSsrf.hostRecords,
  );

  const startedAt = Date.now();
  try {
    await client.send(new HeadBucketCommand({ Bucket: params.bucket }));
    await client.send(
      new ListObjectsV2Command({ Bucket: params.bucket, MaxKeys: 1 }),
    );
    return {
      ok: true,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } finally {
    client.destroy();
  }
}

/**
 * Returns the deterministic S3 object key for a transfer chunk.
 */
export function getChunkObjectKey(
  transferId: string,
  chunkIndex: number,
): string {
  return `transfers/${transferId}/chunk-${chunkIndex}`;
}

/**
 * Returns the deterministic S3 object key for an exchange room file item chunk.
 */
export function getRoomItemChunkKey(
  roomId: string,
  itemId: string,
  chunkIndex: number,
): string {
  return `rooms/${roomId}/items/${itemId}/chunk-${chunkIndex}`;
}

/**
 * Scales presigned GET URL lifetime (300s..3600s) proportionally to chunk count
 * so multi-gigabyte OPFS downloads never expire mid-transfer.
 */
export function computePresignedGetTtlSeconds(chunkCount: number): number {
  const safeCount = Math.max(1, Math.trunc(chunkCount));
  return Math.min(3600, Math.max(PRESIGNED_GET_EXPIRES_SECONDS, 300 + safeCount * 10));
}

/**
 * Generates short-lived (10-minute) S3 presigned PUT URLs for chunk indices `0..chunkCount-1`.
 */
export async function createPresignedPutUrls(
  transferId: string,
  chunkCount: number,
  totalSizeBytes: number,
  storageOrgId?: string | null,
): Promise<string[]> {
  const indices: number[] = [];
  for (let i = 0; i < chunkCount; i++) {
    indices.push(i);
  }
  const map = await createPresignedPutUrlsForIndices(
    transferId,
    indices,
    chunkCount,
    totalSizeBytes,
    storageOrgId,
  );
  return indices.map((i) => map[i]!);
}

/**
 * Generates short-lived (10-minute) S3 presigned PUT URLs keyed by explicit chunk indices,
 * with `ContentLength` bound to the exact expected AES-GCM ciphertext byte length.
 */
export async function createPresignedPutUrlsForIndices(
  transferId: string,
  chunkIndices: readonly number[],
  chunkCount: number,
  totalSizeBytes: number,
  storageOrgId?: string | null,
): Promise<Record<number, string>> {
  return withStorageBackend(storageOrgId, async ({ config, presignClient }) => {
    const entries = await Promise.all(
      chunkIndices.map(async (chunkIndex) => {
        const contentLength = expectedChunkCiphertextBytes(
          totalSizeBytes,
          chunkCount,
          chunkIndex,
        );
        const command = new PutObjectCommand({
          Bucket: config.bucket,
          Key: getChunkObjectKey(transferId, chunkIndex),
          ContentType: "application/octet-stream",
          ContentLength: contentLength,
        });
        const url = await getSignedUrl(presignClient, command, {
          expiresIn: PRESIGNED_PUT_EXPIRES_SECONDS,
        });
        return [chunkIndex, url] as const;
      }),
    );

    const result: Record<number, string> = {};
    for (const [idx, url] of entries) {
      result[idx] = url;
    }
    return result;
  });
}

/**
 * Generates S3 presigned GET URLs for chunk downloads with TTL scaled to payload size.
 */
export async function createPresignedGetUrls(
  transferId: string,
  chunkCount: number,
  storageOrgId?: string | null,
): Promise<string[]> {
  return withStorageBackend(storageOrgId, async ({ config, presignClient }) => {
    const expiresIn = computePresignedGetTtlSeconds(chunkCount);

    const tasks: Promise<string>[] = [];
    for (let i = 0; i < chunkCount; i++) {
      const command = new GetObjectCommand({
        Bucket: config.bucket,
        Key: getChunkObjectKey(transferId, i),
      });
      tasks.push(
        getSignedUrl(presignClient, command, {
          expiresIn,
        }),
      );
    }
    return Promise.all(tasks);
  });
}

/**
 * Lists all `transfers/${transferId}/chunk-*` objects currently persisted in S3/MinIO.
 */
export async function listTransferChunks(
  transferId: string,
  storageOrgId?: string | null,
): Promise<StoredChunkInfo[]> {
  return withStorageBackend(storageOrgId, async ({ config, internalClient }) => {
    const prefix = `transfers/${transferId}/chunk-`;

    const chunks: StoredChunkInfo[] = [];
    let continuationToken: string | undefined;
    let pageCount = 0;

    do {
      if (pageCount >= MAX_S3_LIST_PAGES) {
        throw new Error(
          `S3 ListObjectsV2 exceeded ${MAX_S3_LIST_PAGES} pages for prefix ${prefix}.`,
        );
      }
      pageCount += 1;
      const res = await internalClient.send(
        new ListObjectsV2Command({
          Bucket: config.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );

      for (const item of res.Contents ?? []) {
        const key = item.Key;
        if (!key || !key.startsWith(prefix)) continue;
        const suffix = key.slice(prefix.length);
        if (!/^(0|[1-9]\d*)$/.test(suffix)) continue;
        const chunkIndex = Number.parseInt(suffix, 10);
        const etag = item.ETag ? item.ETag.replace(/^"+|"+$/g, "") : null;
        chunks.push({
          chunkIndex,
          key,
          sizeBytes: item.Size ?? 0,
          etag,
        });
      }

      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);

    chunks.sort((a, b) => a.chunkIndex - b.chunkIndex);
    return chunks;
  });
}

/**
 * Deletes all encrypted chunk objects for a transfer in batches of up to 1,000 keys.
 */
export async function deleteTransferChunks(
  transferId: string,
  chunkCount: number,
  storageOrgId?: string | null,
): Promise<void> {
  if (chunkCount <= 0) {
    return;
  }

  await withStorageBackend(storageOrgId, async ({ config, internalClient }) => {
    for (let start = 0; start < chunkCount; start += DELETE_BATCH_LIMIT) {
      const end = Math.min(start + DELETE_BATCH_LIMIT, chunkCount);
      const objects: { Key: string }[] = [];
      for (let i = start; i < end; i++) {
        objects.push({ Key: getChunkObjectKey(transferId, i) });
      }

      await internalClient.send(
        new DeleteObjectsCommand({
          Bucket: config.bucket,
          Delete: {
            Objects: objects,
            Quiet: true,
          },
        }),
      );
    }
  });
}

export interface DeletePrefixOptions {
  readonly timeoutMs?: number;
}

/**
 * Enumerates and deletes every S3 object under `transfers/${transferId}/` (orphan & burn safe).
 */
export async function deleteTransferPrefixObjects(
  transferId: string,
  storageOrgId?: string | null,
  options?: DeletePrefixOptions,
): Promise<number> {
  return deletePrefixObjects(`transfers/${transferId}/`, storageOrgId, options);
}

async function deletePrefixObjects(
  prefix: string,
  storageOrgId?: string | null,
  options?: DeletePrefixOptions,
): Promise<number> {
  return withStorageBackend(storageOrgId, async ({ config, internalClient }) => {
    const timeoutMs =
      typeof options?.timeoutMs === "number" &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? options.timeoutMs
        : null;
    const controller = timeoutMs !== null ? new AbortController() : null;
    const timer =
      controller && timeoutMs !== null
        ? setTimeout(() => {
            controller.abort(
              new Error(
                `Storage delete timed out after ${timeoutMs}ms for prefix ${prefix}`,
              ),
            );
          }, timeoutMs)
        : null;
    timer?.unref?.();

    let deletedCount = 0;
    let continuationToken: string | undefined;
    let pageCount = 0;

    try {
      do {
        if (pageCount >= MAX_S3_LIST_PAGES) {
          throw new Error(
            `S3 ListObjectsV2 exceeded ${MAX_S3_LIST_PAGES} pages for prefix ${prefix}.`,
          );
        }
        pageCount += 1;
        const res = await internalClient.send(
          new ListObjectsV2Command({
            Bucket: config.bucket,
            Prefix: prefix,
            ContinuationToken: continuationToken,
          }),
          controller ? { abortSignal: controller.signal } : undefined,
        );

        const keys = (res.Contents ?? [])
          .map((obj) => obj.Key)
          .filter((key): key is string => Boolean(key));

        for (let i = 0; i < keys.length; i += DELETE_BATCH_LIMIT) {
          const batch = keys.slice(i, i + DELETE_BATCH_LIMIT);
          const delRes = await internalClient.send(
            new DeleteObjectsCommand({
              Bucket: config.bucket,
              Delete: {
                Objects: batch.map((Key) => ({ Key })),
                Quiet: true,
              },
            }),
            controller ? { abortSignal: controller.signal } : undefined,
          );
          if (delRes.Errors && delRes.Errors.length > 0) {
            const codes = delRes.Errors.slice(0, 5)
              .map((e) => `${e.Key ?? "unknown"}:${e.Code ?? "Error"}`)
              .join(", ");
            throw new Error(
              `S3 DeleteObjects reported ${delRes.Errors.length} error(s) for prefix ${prefix}: ${codes}`,
            );
          }
          deletedCount += batch.length;
        }

        continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (continuationToken);

      return deletedCount;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  });
}

export async function createRoomItemPresignedPutUrls(
  roomId: string,
  itemId: string,
  chunkCount: number,
  totalSizeBytes: number,
  storageOrgId?: string | null,
): Promise<string[]> {
  return withStorageBackend(storageOrgId, async ({ config, presignClient }) => {
    const tasks: Promise<string>[] = [];
    for (let i = 0; i < chunkCount; i++) {
      const contentLength = expectedChunkCiphertextBytes(
        totalSizeBytes,
        chunkCount,
        i,
      );
      const command = new PutObjectCommand({
        Bucket: config.bucket,
        Key: getRoomItemChunkKey(roomId, itemId, i),
        ContentType: "application/octet-stream",
        ContentLength: contentLength,
      });
      tasks.push(
        getSignedUrl(presignClient, command, {
          expiresIn: PRESIGNED_PUT_EXPIRES_SECONDS,
        }),
      );
    }
    return Promise.all(tasks);
  });
}

export async function createRoomItemPresignedGetUrls(
  roomId: string,
  itemId: string,
  chunkCount: number,
  storageOrgId?: string | null,
): Promise<string[]> {
  return withStorageBackend(storageOrgId, async ({ config, presignClient }) => {
    const expiresIn = computePresignedGetTtlSeconds(chunkCount);
    const tasks: Promise<string>[] = [];
    for (let i = 0; i < chunkCount; i++) {
      const command = new GetObjectCommand({
        Bucket: config.bucket,
        Key: getRoomItemChunkKey(roomId, itemId, i),
      });
      tasks.push(
        getSignedUrl(presignClient, command, {
          expiresIn,
        }),
      );
    }
    return Promise.all(tasks);
  });
}

export async function listRoomItemChunks(
  roomId: string,
  itemId: string,
  storageOrgId?: string | null,
): Promise<StoredChunkInfo[]> {
  return withStorageBackend(storageOrgId, async ({ config, internalClient }) => {
    const prefix = `rooms/${roomId}/items/${itemId}/chunk-`;

    const chunks: StoredChunkInfo[] = [];
    let continuationToken: string | undefined;
    let pageCount = 0;

    do {
      if (pageCount >= MAX_S3_LIST_PAGES) {
        throw new Error(
          `S3 ListObjectsV2 exceeded ${MAX_S3_LIST_PAGES} pages for prefix ${prefix}.`,
        );
      }
      pageCount += 1;
      const res = await internalClient.send(
        new ListObjectsV2Command({
          Bucket: config.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );

      for (const item of res.Contents ?? []) {
        const key = item.Key;
        if (!key || !key.startsWith(prefix)) continue;
        const suffix = key.slice(prefix.length);
        if (!/^(0|[1-9]\d*)$/.test(suffix)) continue;
        const chunkIndex = Number.parseInt(suffix, 10);
        const etag = item.ETag ? item.ETag.replace(/^"+|"+$/g, "") : null;
        chunks.push({
          chunkIndex,
          key,
          sizeBytes: item.Size ?? 0,
          etag,
        });
      }

      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);

    chunks.sort((a, b) => a.chunkIndex - b.chunkIndex);
    return chunks;
  });
}

export async function deleteRoomItemPrefixObjects(
  roomId: string,
  itemId: string,
  storageOrgId?: string | null,
  options?: DeletePrefixOptions,
): Promise<number> {
  return deletePrefixObjects(
    `rooms/${roomId}/items/${itemId}/`,
    storageOrgId,
    options,
  );
}

export async function deleteRoomPrefixObjects(
  roomId: string,
  storageOrgId?: string | null,
  options?: DeletePrefixOptions,
): Promise<number> {
  return deletePrefixObjects(`rooms/${roomId}/`, storageOrgId, options);
}

/**
 * Performs a lightweight S3/MinIO readiness check (`HeadBucket`) on the default bucket.
 */
export async function checkDefaultStorageHealth(): Promise<boolean> {
  try {
    const { config, internalClient } = await resolveStorageBackend(null);
    await internalClient.send(
      new HeadBucketCommand({ Bucket: config.bucket }),
      { abortSignal: AbortSignal.timeout(4000) },
    );
    return true;
  } catch {
    return false;
  }
}
