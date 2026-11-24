import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const PRESIGNED_PUT_EXPIRES_SECONDS = 600; // 10 minutes
export const PRESIGNED_GET_EXPIRES_SECONDS = 300; // 5 minutes base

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

function createS3Client(endpoint: string, config: StorageConfig): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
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
): Promise<string[]> {
  const indices: number[] = [];
  for (let i = 0; i < chunkCount; i++) {
    indices.push(i);
  }
  const map = await createPresignedPutUrlsForIndices(transferId, indices);
  return indices.map((i) => map[i]!);
}

/**
 * Generates short-lived (10-minute) S3 presigned PUT URLs keyed by explicit chunk indices.
 */
export async function createPresignedPutUrlsForIndices(
  transferId: string,
  chunkIndices: readonly number[],
): Promise<Record<number, string>> {
  const config = getStorageConfig();
  const client = getPresignS3Client(config);

  const entries = await Promise.all(
    chunkIndices.map(async (chunkIndex) => {
      const command = new PutObjectCommand({
        Bucket: config.bucket,
        Key: getChunkObjectKey(transferId, chunkIndex),
        ContentType: "application/octet-stream",
      });
      const url = await getSignedUrl(client, command, {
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
}

/**
 * Generates S3 presigned GET URLs for chunk downloads with TTL scaled to payload size.
 */
export async function createPresignedGetUrls(
  transferId: string,
  chunkCount: number,
): Promise<string[]> {
  const config = getStorageConfig();
  const client = getPresignS3Client(config);
  const expiresIn = computePresignedGetTtlSeconds(chunkCount);

  const tasks: Promise<string>[] = [];
  for (let i = 0; i < chunkCount; i++) {
    const command = new GetObjectCommand({
      Bucket: config.bucket,
      Key: getChunkObjectKey(transferId, i),
    });
    tasks.push(
      getSignedUrl(client, command, {
        expiresIn,
      }),
    );
  }
  return Promise.all(tasks);
}

/**
 * Lists all `transfers/${transferId}/chunk-*` objects currently persisted in S3/MinIO.
 */
export async function listTransferChunks(
  transferId: string,
): Promise<StoredChunkInfo[]> {
  const config = getStorageConfig();
  const client = getInternalS3Client(config);
  const prefix = `transfers/${transferId}/chunk-`;

  const chunks: StoredChunkInfo[] = [];
  let continuationToken: string | undefined;

  do {
    const res = await client.send(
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
}

/**
 * Deletes all encrypted chunk objects for a transfer in batches of up to 1,000 keys.
 */
export async function deleteTransferChunks(
  transferId: string,
  chunkCount: number,
): Promise<void> {
  if (chunkCount <= 0) {
    return;
  }

  const config = getStorageConfig();
  const client = getInternalS3Client(config);

  for (let start = 0; start < chunkCount; start += DELETE_BATCH_LIMIT) {
    const end = Math.min(start + DELETE_BATCH_LIMIT, chunkCount);
    const objects: { Key: string }[] = [];
    for (let i = start; i < end; i++) {
      objects.push({ Key: getChunkObjectKey(transferId, i) });
    }

    await client.send(
      new DeleteObjectsCommand({
        Bucket: config.bucket,
        Delete: {
          Objects: objects,
          Quiet: true,
        },
      }),
    );
  }
}

/**
 * Enumerates and deletes every S3 object under `transfers/${transferId}/` (orphan & burn safe).
 */
export async function deleteTransferPrefixObjects(
  transferId: string,
): Promise<number> {
  const config = getStorageConfig();
  const client = getInternalS3Client(config);
  const prefix = `transfers/${transferId}/`;

  let deletedCount = 0;
  let continuationToken: string | undefined;

  do {
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: config.bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );

    const keys = (res.Contents ?? [])
      .map((obj) => obj.Key)
      .filter((key): key is string => Boolean(key));

    for (let i = 0; i < keys.length; i += DELETE_BATCH_LIMIT) {
      const batch = keys.slice(i, i + DELETE_BATCH_LIMIT);
      await client.send(
        new DeleteObjectsCommand({
          Bucket: config.bucket,
          Delete: {
            Objects: batch.map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
      );
      deletedCount += batch.length;
    }

    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);

  return deletedCount;
}
