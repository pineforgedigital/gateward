import { describe, expect, it } from "vitest";
import {
  BACKUP_HEADER_BYTES,
  BACKUP_MAGIC,
  decryptBackupBuffer,
  encryptBackupBuffer,
  MIN_BACKUP_KEY_LENGTH,
  normalizeLibpqUrl,
  selectExpiredBackupKeys,
  sha256Hex,
} from "../../../../scripts/backup-crypto.mjs";

const TEST_SECRET = "0123456789abcdef0123456789abcdef";

describe("Gateward encrypted database backup envelope (GWBK v1)", () => {
  it("encrypts and decrypts binary and empty buffers with authenticated checksum match", () => {
    for (const sample of [
      Buffer.from("PGDMP\x01\x0e\x00binary-postgres-dump-payload-\x00\xff", "latin1"),
      Buffer.alloc(0),
    ]) {
      const envelope = encryptBackupBuffer(sample, TEST_SECRET);
      expect(envelope.subarray(0, 4).equals(BACKUP_MAGIC)).toBe(true);
      expect(envelope.byteLength).toBe(BACKUP_HEADER_BYTES + sample.byteLength);

      const restored = decryptBackupBuffer(envelope, TEST_SECRET);
      expect(restored.equals(sample)).toBe(true);
      expect(sha256Hex(restored)).toBe(sha256Hex(sample));
    }
  });

  it("rejects short secrets, placeholder secrets, wrong secrets, and truncated envelopes", () => {
    const shortSecret = "x".repeat(MIN_BACKUP_KEY_LENGTH - 1);
    expect(() => encryptBackupBuffer(Buffer.from("data"), shortSecret)).toThrow();
    expect(() =>
      encryptBackupBuffer(Buffer.from("data"), "replace-with-32-byte-random-hex"),
    ).toThrow(/placeholder/i);
    expect(() =>
      encryptBackupBuffer(Buffer.from("data"), "REPLACE-WITH-32-BYTE-RANDOM-HEX"),
    ).toThrow(/placeholder/i);

    const envelope = encryptBackupBuffer(Buffer.from("sensitive-sql-rows"), TEST_SECRET);
    expect(() =>
      decryptBackupBuffer(envelope, "wrong-secret-0123456789abcdef012345"),
    ).toThrow();
    expect(() =>
      decryptBackupBuffer(envelope.subarray(0, BACKUP_HEADER_BYTES - 1), TEST_SECRET),
    ).toThrow();
  });

  it("rejects tampering across header magic, version, salt, iv, tag, and ciphertext", () => {
    const payload = Buffer.from("CREATE TABLE users (...);");
    const envelope = encryptBackupBuffer(payload, TEST_SECRET);

    // Tamper header magic (0), version (4), salt (5), iv (21), tag (33), ciphertext (last byte)
    for (const offset of [0, 4, 5, 21, 33, envelope.byteLength - 1]) {
      const corrupted = Buffer.from(envelope);
      corrupted[offset] = (corrupted[offset] ?? 0) ^ 0xff;
      expect(() => decryptBackupBuffer(corrupted, TEST_SECRET)).toThrow();
    }
  });

  it("selects only expired backups while always preserving the newest snapshot", () => {
    const nowMs = Date.UTC(2026, 11, 17, 12, 0, 0);
    const dayMs = 86_400_000;

    // Even when every backup is older than 14 days, the newest one must never be deleted.
    const allOld = [
      { key: "backups/2026-11-20/gateward-a.dump.gwbk", lastModifiedMs: nowMs - 27 * dayMs },
      { key: "backups/2026-11-25/gateward-b.dump.gwbk", lastModifiedMs: nowMs - 22 * dayMs },
      { key: "backups/2026-11-01/unrelated.txt", lastModifiedMs: nowMs - 45 * dayMs },
    ];
    expect(selectExpiredBackupKeys(allOld, nowMs, 14)).toEqual([
      "backups/2026-11-20/gateward-a.dump.gwbk",
    ]);

    // Normal steady state: recent snapshots kept, >14d expired snapshots pruned.
    const mixed = [
      { key: "backups/2026-12-17/gateward-newest.dump.gwbk", lastModifiedMs: nowMs - 1 * dayMs },
      { key: "backups/2026-12-10/gateward-mid.dump.gwbk", lastModifiedMs: nowMs - 7 * dayMs },
      { key: "backups/2026-12-01/gateward-old1.dump.gwbk", lastModifiedMs: nowMs - 16 * dayMs },
      { key: "backups/2026-11-28/gateward-old2.dump.gwbk", lastModifiedMs: nowMs - 19 * dayMs },
    ];
    expect(selectExpiredBackupKeys(mixed, nowMs, 14)).toEqual([
      "backups/2026-12-01/gateward-old1.dump.gwbk",
      "backups/2026-11-28/gateward-old2.dump.gwbk",
    ]);
  });

  it("strips Node pg-only URI params (uselibpqcompat, pgbouncer) while preserving sslmode and credentials", () => {
    const raw =
      "postgresql://postgres.projref:p%40ss%23word@aws-0-us-east-2.pooler.supabase.com:5432/postgres?sslmode=require&uselibpqcompat=true&pgbouncer=true";
    const normalized = normalizeLibpqUrl(raw);
    expect(normalized).toBe(
      "postgresql://postgres.projref:p%40ss%23word@aws-0-us-east-2.pooler.supabase.com:5432/postgres?sslmode=require",
    );
  });
});
