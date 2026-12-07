import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Pool } from "pg";

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://gateward:gateward_dev_password@localhost:5432/gateward";
const S3_ENDPOINT = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const S3_BUCKET = process.env.S3_BUCKET ?? "gateward-transfers";
const S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID ?? "gateward_minio";
const S3_SECRET_ACCESS_KEY =
  process.env.S3_SECRET_ACCESS_KEY ?? "gateward_minio_dev_password";
const S3_REGION = process.env.S3_REGION ?? "us-east-1";

export function createTestPool(): Pool {
  return new Pool({ connectionString: DATABASE_URL });
}

export function createTestS3(): S3Client {
  return new S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: S3_ACCESS_KEY_ID,
      secretAccessKey: S3_SECRET_ACCESS_KEY,
    },
  });
}

async function deleteTransferS3Chunks(
  s3: S3Client,
  transferIds: readonly string[],
): Promise<void> {
  for (const tid of transferIds) {
    for (let c = 0; c < 4; c += 1) {
      await s3
        .send(
          new DeleteObjectCommand({
            Bucket: S3_BUCKET,
            Key: `transfers/${tid}/chunk-${c}`,
          }),
        )
        .catch(() => undefined);
    }
  }
}

/**
 * Removes all test data created by the given `e2e-pw-*@gateward.dev` accounts,
 * including S3 ciphertext chunks, audit rows, dropboxes, rooms, transfers, and rate-limit state.
 */
export async function cleanupTestUsersByEmail(
  emails: readonly string[],
): Promise<void> {
  const normalized = [
    ...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean)),
  ];
  if (normalized.length === 0) {
    return;
  }

  const pool = createTestPool();
  const s3 = createTestS3();

  try {
    const userRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE email = ANY($1::text[])`,
      [normalized],
    );
    const userIds = userRes.rows.map((r) => r.id);

    if (userIds.length > 0) {
      const txRes = await pool.query<{ id: string }>(
        `SELECT id
         FROM transfers
         WHERE sender_id = ANY($1::uuid[])
            OR recipient_id = ANY($1::uuid[])
            OR dropbox_id IN (
              SELECT id FROM dropboxes WHERE owner_id = ANY($1::uuid[])
            )`,
        [userIds],
      );
      const transferIds = txRes.rows.map((r) => r.id);

      const roomItemRes = await pool.query<{ id: string }>(
        `SELECT ri.id
         FROM room_items ri
         JOIN exchange_rooms er ON er.id = ri.room_id
         WHERE er.creator_user_id = ANY($1::uuid[])`,
        [userIds],
      );
      const roomItemIds = roomItemRes.rows.map((r) => r.id);

      await deleteTransferS3Chunks(s3, [...transferIds, ...roomItemIds]);

      if (transferIds.length > 0) {
        await pool.query(
          `DELETE FROM abuse_reports WHERE target_kind = 'transfer' AND target_id = ANY($1::uuid[])`,
          [transferIds],
        );
        await pool.query(
          `DELETE FROM audit_events WHERE transfer_id = ANY($1::uuid[])`,
          [transferIds],
        );
        await pool.query(
          `DELETE FROM transfers WHERE id = ANY($1::uuid[])`,
          [transferIds],
        );
      }

      await pool.query(
        `DELETE FROM abuse_reports WHERE reviewed_by_user_id = ANY($1::uuid[])`,
        [userIds],
      );

      await pool.query(
        `DELETE FROM audit_events
         WHERE chain_user_id = ANY($1::uuid[]) OR actor_user_id = ANY($1::uuid[])`,
        [userIds],
      );
      await pool.query(
        `DELETE FROM dropboxes WHERE owner_id = ANY($1::uuid[])`,
        [userIds],
      );
      await pool.query(
        `DELETE FROM exchange_rooms WHERE creator_user_id = ANY($1::uuid[])`,
        [userIds],
      );
      await pool.query(
        `DELETE FROM governance_audit_events WHERE scope_id = ANY($1::uuid[])`,
        [userIds],
      );
      await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [
        userIds,
      ]);
    }

    await pool
      .query(`DELETE FROM signup_email_otps WHERE email = ANY($1::text[])`, [
        normalized,
      ])
      .catch(() => undefined);
    await pool
      .query(
        `DELETE FROM organization_email_invites WHERE email = ANY($1::text[])`,
        [normalized],
      )
      .catch(() => undefined);
    await pool.query(`DELETE FROM rate_limits`).catch(() => undefined);
    await pool.query(`DELETE FROM pow_consumed_nonces`).catch(() => undefined);
  } finally {
    await pool.end().catch(() => undefined);
  }
}

/**
 * Cleans up any leftover `e2e-pw-*@gateward.dev` accounts from prior interrupted runs.
 */
export async function cleanupLeftoverPlaywrightUsers(): Promise<void> {
  const pool = createTestPool();
  try {
    const res = await pool.query<{ email: string }>(
      `SELECT email FROM users WHERE email LIKE 'e2e-pw-%@gateward.dev'`,
    );
    const emails = res.rows.map((r) => r.email);
    await pool.end().catch(() => undefined);
    if (emails.length > 0) {
      await cleanupTestUsersByEmail(emails);
    } else {
      const p2 = createTestPool();
      try {
        await p2.query(`DELETE FROM rate_limits`).catch(() => undefined);
        await p2.query(`DELETE FROM pow_consumed_nonces`).catch(() => undefined);
      } finally {
        await p2.end().catch(() => undefined);
      }
    }
  } catch {
    await pool.end().catch(() => undefined);
  }
}
