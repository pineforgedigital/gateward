import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  decryptBackupBuffer,
  encryptBackupBuffer,
  loadLocalEnvFiles,
  MIN_BACKUP_KEY_LENGTH,
  normalizeLibpqUrl,
  selectExpiredBackupKeys,
  sha256Hex,
} from "./backup-crypto.mjs";

function parseRetentionDays(raw) {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return 14;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) return 14;
  return Math.max(1, Math.min(365, parsed));
}

function formatUtcTimestamp(date) {
  const pad = (n) => String(n).padStart(2, "0");
  const y = date.getUTCFullYear();
  const m = pad(date.getUTCMonth() + 1);
  const d = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mm = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  return {
    dayFolder: `${y}-${m}-${d}`,
    fileStamp: `${y}${m}${d}-${hh}${mm}${ss}Z`,
  };
}

function main() {
  loadLocalEnvFiles(process.cwd());

  const databaseUrl =
    process.env.BACKUP_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim() || "";
  const encryptionKey = process.env.DB_BACKUP_ENCRYPTION_KEY?.trim() || "";
  const endpoint =
    process.env.BACKUP_S3_ENDPOINT?.trim() || process.env.S3_ENDPOINT?.trim() || "";
  const bucket = process.env.BACKUP_S3_BUCKET?.trim() || "";
  const accessKeyId =
    process.env.BACKUP_S3_ACCESS_KEY_ID?.trim() || process.env.S3_ACCESS_KEY_ID?.trim() || "";
  const secretAccessKey =
    process.env.BACKUP_S3_SECRET_ACCESS_KEY?.trim() ||
    process.env.S3_SECRET_ACCESS_KEY?.trim() ||
    "";
  const region = process.env.BACKUP_S3_REGION?.trim() || "auto";
  const forcePathStyle =
    process.env.BACKUP_S3_FORCE_PATH_STYLE?.trim().toLowerCase() === "true";
  const retentionDays = parseRetentionDays(process.env.BACKUP_RETENTION_DAYS);

  const missing = [];
  if (!databaseUrl) missing.push("BACKUP_DATABASE_URL (or DATABASE_URL)");
  if (!encryptionKey) missing.push("DB_BACKUP_ENCRYPTION_KEY");
  if (!endpoint) missing.push("BACKUP_S3_ENDPOINT (or S3_ENDPOINT)");
  if (!bucket) missing.push("BACKUP_S3_BUCKET");
  if (!accessKeyId) missing.push("BACKUP_S3_ACCESS_KEY_ID (or S3_ACCESS_KEY_ID)");
  if (!secretAccessKey) missing.push("BACKUP_S3_SECRET_ACCESS_KEY (or S3_SECRET_ACCESS_KEY)");

  if (missing.length > 0) {
    process.stderr.write(
      `[db:backup] Missing required environment variable(s): ${missing.join(", ")}\n`,
    );
    process.exit(1);
  }

  if (encryptionKey.length < MIN_BACKUP_KEY_LENGTH) {
    process.stderr.write(
      `[db:backup] DB_BACKUP_ENCRYPTION_KEY must be at least ${MIN_BACKUP_KEY_LENGTH} characters.\n`,
    );
    process.exit(1);
  }

  return runBackup({
    databaseUrl,
    encryptionKey,
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    region,
    forcePathStyle,
    retentionDays,
  });
}

function buildLibpqEnv(rawUrl, baseEnv) {
  const parsed = new URL(normalizeLibpqUrl(rawUrl));
  const dbName = parsed.pathname.replace(/^\/+/, "");
  const env = {
    ...baseEnv,
    PGCONNECT_TIMEOUT: "30",
    PGHOST: parsed.hostname,
    PGPORT: parsed.port || "5432",
    PGUSER: decodeURIComponent(parsed.username),
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGDATABASE: decodeURIComponent(dbName),
  };
  const sslMode = parsed.searchParams.get("sslmode");
  if (sslMode) {
    env.PGSSLMODE = sslMode;
  }
  return env;
}

async function runBackup({
  databaseUrl,
  encryptionKey,
  endpoint,
  bucket,
  accessKeyId,
  secretAccessKey,
  region,
  forcePathStyle,
  retentionDays,
}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gateward-backup-"));
  const dumpPath = path.join(tmpDir, "gateward.dump");

  try {
    const dumpRes = spawnSync(
      "pg_dump",
      [
        "--format=custom",
        "--no-owner",
        "--no-privileges",
        "--compress=9",
        "--file",
        dumpPath,
      ],
      {
        encoding: "utf8",
        env: buildLibpqEnv(databaseUrl, process.env),
      },
    );

    if (dumpRes.error) {
      throw new Error(`Failed to spawn pg_dump: ${dumpRes.error.message}`);
    }
    if (dumpRes.status !== 0) {
      const sanitizedErr = (dumpRes.stderr || "")
        .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "postgresql://[REDACTED]")
        .trim();
      throw new Error(
        `pg_dump exited with code ${dumpRes.status}${sanitizedErr ? `: ${sanitizedErr}` : ""}`,
      );
    }

    if (!fs.existsSync(dumpPath)) {
      throw new Error("pg_dump completed without producing an output dump file.");
    }

    const plainBuf = fs.readFileSync(dumpPath);
    if (plainBuf.byteLength === 0) {
      throw new Error("pg_dump produced an empty 0-byte dump file.");
    }

    let plaintextSha256;
    let plaintextByteLength;
    let encryptedBuf;
    let verifiedPlain;
    try {
      plaintextSha256 = sha256Hex(plainBuf);
      plaintextByteLength = plainBuf.byteLength;
      encryptedBuf = encryptBackupBuffer(plainBuf, encryptionKey);
    } finally {
      plainBuf.fill(0);
    }

    // Self-verify the encrypted archive before uploading so corrupt/unreadable backups are never stored.
    let verifiedSha256;
    try {
      verifiedPlain = decryptBackupBuffer(encryptedBuf, encryptionKey);
      verifiedSha256 = sha256Hex(verifiedPlain);
    } finally {
      verifiedPlain?.fill(0);
    }
    if (verifiedSha256 !== plaintextSha256) {
      throw new Error("Encrypted backup self-verification checksum mismatch.");
    }

    const now = new Date();
    const { dayFolder, fileStamp } = formatUtcTimestamp(now);
    const objectKey = `backups/${dayFolder}/gateward-${fileStamp}.dump.gwbk`;

    const client = new S3Client({
      region,
      endpoint,
      forcePathStyle,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        Body: encryptedBuf,
        ContentType: "application/octet-stream",
        Metadata: {
          format: "gwbk-v1",
          "sha256-plaintext": plaintextSha256,
          "plaintext-bytes": String(plaintextByteLength),
        },
      }),
    );

    // Prune expired backup snapshots while always retaining the newest snapshot.
    const existing = [];
    let continuationToken;
    do {
      const listRes = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: "backups/",
          ContinuationToken: continuationToken,
        }),
      );
      for (const item of listRes.Contents ?? []) {
        if (item.Key && item.LastModified) {
          existing.push({
            key: item.Key,
            lastModifiedMs: item.LastModified.getTime(),
          });
        }
      }
      continuationToken = listRes.IsTruncated ? listRes.NextContinuationToken : undefined;
    } while (continuationToken);

    const expiredKeys = selectExpiredBackupKeys(existing, now.getTime(), retentionDays);
    let prunedCount = 0;
    const deleteErrors = [];
    for (let i = 0; i < expiredKeys.length; i += 1000) {
      const chunk = expiredKeys.slice(i, i + 1000);
      const deleteRes = await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: chunk.map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
      );
      if (Array.isArray(deleteRes?.Errors) && deleteRes.Errors.length > 0) {
        deleteErrors.push(...deleteRes.Errors);
      }
      prunedCount += chunk.length - (deleteRes?.Errors?.length ?? 0);
    }
    if (deleteErrors.length > 0) {
      const sample = deleteErrors
        .slice(0, 5)
        .map((e) => `${e.Key ?? "unknown"} (${e.Code ?? "error"})`)
        .join(", ");
      throw new Error(
        `Backup uploaded, but failed to prune ${deleteErrors.length} expired snapshot(s): ${sample}`,
      );
    }

    process.stdout.write(
      `[db:backup] Success: s3://${bucket}/${objectKey} (${encryptedBuf.byteLength} encrypted bytes, sha256=${plaintextSha256.slice(0, 12)}..., retained_window=${retentionDays}d, pruned=${prunedCount})\n`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

Promise.resolve(main()).catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[db:backup] ERROR: ${message}\n`);
  process.exit(1);
});
