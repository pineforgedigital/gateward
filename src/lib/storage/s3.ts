import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const PRESIGNED_PUT_EXPIRES_SECONDS = 600; // 10 minutes
export const PRESIGNED_GET_EXPIRES_SECONDS = 300; // 5 minutes

const DELETE_BATCH_LIMIT = 1000;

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
 * Generates short-lived (10-minute) S3 presigned PUT URLs for chunk uploads.
 */
export async function createPresignedPutUrls(
  transferId: string,
  chunkCount: number,
): Promise<string[]> {
  const config = getStorageConfig();
  const client = getPresignS3Client(config);

  const tasks: Promise<string>[] = [];
  for (let i = 0; i < chunkCount; i++) {
    const command = new PutObjectCommand({
      Bucket: config.bucket,
      Key: getChunkObjectKey(transferId, i),
      ContentType: "application/octet-stream",
    });
    tasks.push(
      getSignedUrl(client, command, {
        expiresIn: PRESIGNED_PUT_EXPIRES_SECONDS,
      }),
    );
  }
  return Promise.all(tasks);
}

/**
 * Generates short-lived (5-minute) S3 presigned GET URLs for chunk downloads.
 */
export async function createPresignedGetUrls(
  transferId: string,
  chunkCount: number,
): Promise<string[]> {
  const config = getStorageConfig();
  const client = getPresignS3Client(config);

  const tasks: Promise<string>[] = [];
  for (let i = 0; i < chunkCount; i++) {
    const command = new GetObjectCommand({
      Bucket: config.bucket,
      Key: getChunkObjectKey(transferId, i),
    });
    tasks.push(
      getSignedUrl(client, command, {
        expiresIn: PRESIGNED_GET_EXPIRES_SECONDS,
      }),
    );
  }
  return Promise.all(tasks);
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
