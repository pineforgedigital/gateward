export const BACKUP_MAGIC: Buffer;
export const BACKUP_VERSION: number;
export const BACKUP_SALT_BYTES: number;
export const BACKUP_IV_BYTES: number;
export const BACKUP_TAG_BYTES: number;
export const BACKUP_HEADER_BYTES: number;
export const MIN_BACKUP_KEY_LENGTH: number;

export function deriveBackupKey(secret: string, salt: Buffer): Buffer;
export function encryptBackupBuffer(plaintextBuffer: Buffer, secret: string): Buffer;
export function decryptBackupBuffer(envelopeBuffer: Buffer, secret: string): Buffer;
export function sha256Hex(buffer: Buffer): string;

export interface BackupObjectEntry {
  readonly key: string;
  readonly lastModifiedMs: number;
}

export function selectExpiredBackupKeys(
  objects: readonly BackupObjectEntry[],
  nowMs: number,
  retentionDays: number,
): string[];

export function loadLocalEnvFiles(repoRoot?: string): void;
export function normalizeLibpqUrl(rawUrl: string): string;
