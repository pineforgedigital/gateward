import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  decryptBackupBuffer,
  loadLocalEnvFiles,
  MIN_BACKUP_KEY_LENGTH,
  normalizeLibpqUrl,
  sha256Hex,
} from "./backup-crypto.mjs";

function parseCliArgs(argv) {
  const opts = {
    latest: false,
    key: null,
    file: null,
    out: null,
    apply: false,
    confirmOverwrite: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--latest") {
      opts.latest = true;
    } else if (arg === "--key") {
      opts.key = argv[++i] ?? null;
    } else if (arg === "--file") {
      opts.file = argv[++i] ?? null;
    } else if (arg === "--out") {
      opts.out = argv[++i] ?? null;
    } else if (arg === "--apply") {
      opts.apply = true;
    } else if (arg === "--confirm-database-overwrite") {
      opts.confirmOverwrite = true;
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        [
          "Usage:",
          "  npm run db:restore -- --latest --out ./gateward.dump",
          "  npm run db:restore -- --key backups/YYYY-MM-DD/gateward-....dump.gwbk --out ./gateward.dump",
          "  npm run db:restore -- --file ./local.dump.gwbk --out ./gateward.dump",
          "  npm run db:restore -- --latest --apply --confirm-database-overwrite",
          "",
        ].join("\n"),
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  return opts;
}

async function readBodyToBuffer(body) {
  if (!body) {
    throw new Error("Empty S3 response body.");
  }
  const chunks = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function findLatestBackupKey(client, bucket) {
  let continuationToken;
  let newest = null;
  do {
    const listRes = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: "backups/",
        ContinuationToken: continuationToken,
      }),
    );
    for (const item of listRes.Contents ?? []) {
      if (
        item.Key &&
        item.Key.endsWith(".dump.gwbk") &&
        item.LastModified &&
        (!newest || item.LastModified.getTime() > newest.lastModifiedMs)
      ) {
        newest = {
          key: item.Key,
          lastModifiedMs: item.LastModified.getTime(),
        };
      }
    }
    continuationToken = listRes.IsTruncated ? listRes.NextContinuationToken : undefined;
  } while (continuationToken);

  if (!newest) {
    throw new Error(`No .dump.gwbk backups found in bucket "${bucket}".`);
  }
  return newest.key;
}

async function main() {
  loadLocalEnvFiles(process.cwd());

  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.latest && !opts.key && !opts.file) {
    throw new Error("Specify one source: --latest, --key <objectKey>, or --file <localPath>.");
  }
  if (!opts.out && !opts.apply) {
    throw new Error("Specify --out <path> to extract the decrypted dump, or --apply --confirm-database-overwrite to restore into a database.");
  }
  if (opts.apply && !opts.confirmOverwrite) {
    throw new Error(
      "Refusing live database overwrite without --confirm-database-overwrite.",
    );
  }

  const encryptionKey = process.env.DB_BACKUP_ENCRYPTION_KEY?.trim() || "";
  if (!encryptionKey || encryptionKey.length < MIN_BACKUP_KEY_LENGTH) {
    throw new Error(
      `DB_BACKUP_ENCRYPTION_KEY (at least ${MIN_BACKUP_KEY_LENGTH} characters) is required.`,
    );
  }

  let encryptedBuf;
  let expectedSha256 = null;
  let sourceLabel;

  if (opts.file) {
    const resolved = path.resolve(opts.file);
    encryptedBuf = fs.readFileSync(resolved);
    sourceLabel = resolved;
  } else {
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

    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        "Remote backup download requires BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID, and BACKUP_S3_SECRET_ACCESS_KEY.",
      );
    }

    const client = new S3Client({
      region,
      endpoint,
      forcePathStyle,
      credentials: { accessKeyId, secretAccessKey },
    });

    const objectKey = opts.key || (await findLatestBackupKey(client, bucket));
    const getRes = await client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: objectKey,
      }),
    );
    encryptedBuf = await readBodyToBuffer(getRes.Body);
    expectedSha256 = getRes.Metadata?.["sha256-plaintext"] ?? null;
    sourceLabel = `s3://${bucket}/${objectKey}`;
  }

  const plainBuf = decryptBackupBuffer(encryptedBuf, encryptionKey);
  const actualSha256 = sha256Hex(plainBuf);
  if (expectedSha256 && expectedSha256 !== actualSha256) {
    plainBuf.fill(0);
    throw new Error("Decrypted dump checksum does not match object metadata.");
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gateward-restore-"));
  try {
    if (opts.out) {
      const outPath = path.resolve(opts.out);
      fs.writeFileSync(outPath, plainBuf, { mode: 0o600 });
      process.stdout.write(
        `[db:restore] Decrypted ${sourceLabel} -> ${outPath} (${plainBuf.byteLength} bytes, sha256=${actualSha256.slice(0, 12)}...)\n`,
      );
    }

    if (opts.apply) {
      const targetUrl =
        process.env.RESTORE_DATABASE_URL?.trim() ||
        process.env.DATABASE_URL?.trim() ||
        "";
      if (!targetUrl) {
        throw new Error(
          "Live restore requires RESTORE_DATABASE_URL (recommended) or DATABASE_URL.",
        );
      }

      const tmpDump = path.join(tmpDir, "restore.dump");
      fs.writeFileSync(tmpDump, plainBuf);

      const parsedDbUrl = new URL(normalizeLibpqUrl(targetUrl));
      const restoreEnv = {
        ...process.env,
        PGCONNECT_TIMEOUT: "30",
        PGHOST: parsedDbUrl.hostname,
        PGPORT: parsedDbUrl.port || "5432",
        PGUSER: decodeURIComponent(parsedDbUrl.username),
        PGPASSWORD: decodeURIComponent(parsedDbUrl.password),
        PGDATABASE: decodeURIComponent(parsedDbUrl.pathname.replace(/^\/+/, "")),
      };
      const sslMode = parsedDbUrl.searchParams.get("sslmode");
      if (sslMode) {
        restoreEnv.PGSSLMODE = sslMode;
      }

      const restoreRes = spawnSync(
        "pg_restore",
        [
          "--clean",
          "--if-exists",
          "--no-owner",
          "--no-privileges",
          "--no-comments",
          "--single-transaction",
          "--dbname",
          restoreEnv.PGDATABASE,
          tmpDump,
        ],
        {
          encoding: "utf8",
          env: restoreEnv,
        },
      );

      if (restoreRes.error) {
        throw new Error(`Failed to spawn pg_restore: ${restoreRes.error.message}`);
      }
      if (restoreRes.status !== 0) {
        const sanitizedErr = (restoreRes.stderr || "")
          .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "postgresql://[REDACTED]")
          .trim();
        throw new Error(
          `pg_restore exited with code ${restoreRes.status}${sanitizedErr ? `: ${sanitizedErr}` : ""}`,
        );
      }

      process.stdout.write(
        `[db:restore] Database restore completed cleanly from ${sourceLabel} (sha256=${actualSha256.slice(0, 12)}...).\n`,
      );
    }
  } finally {
    plainBuf.fill(0);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[db:restore] ERROR: ${message}\n`);
  process.exit(1);
});
