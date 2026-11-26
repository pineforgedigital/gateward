import type { ParsedCsvRecipient } from "@/lib/batches/csv";
import {
  buildBundleManifest,
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  type ChunkByteSource,
  deriveSplitPinKeys,
  deriveTransferKeys,
  encodeBase64Url,
  encodeMasterTransferKey,
  encryptMetadata,
  encryptTransferLabel,
  fromBlob,
  fromBlobs,
  fromBytes,
  generateMasterTransferKey,
  generatePinSalt,
  generateServerKeyShare,
  type TransferMetadata,
} from "@/lib/crypto";
import type {
  ChecklistSlotDefinition,
  DropboxIntakeField,
} from "@/lib/dropboxes/validation";
import type { ReminderOffsetHours } from "@/lib/reminders";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

export const DEFAULT_BULK_CONCURRENCY = 3;

const textEncoder = new TextEncoder();

export type BulkRowState =
  | "queued"
  | "encrypting"
  | "uploading"
  | "sending"
  | "sent"
  | "failed";

export interface BulkRowProgress {
  readonly email: string;
  readonly state: BulkRowState;
  readonly transferId?: string;
  readonly dropboxId?: string;
  readonly error?: string;
}

/**
 * Bounded-concurrency runner (clamped 1..3 workers) so dispatching up to 50 independent
 * encrypted transfers never saturates browser memory or network sockets.
 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (items.length === 0) return;
  const maxWorkers = Math.max(
    1,
    Math.min(DEFAULT_BULK_CONCURRENCY, Math.floor(concurrency)),
  );
  let cursor = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      if (signal?.aborted) {
        return;
      }
      const nextIndex = cursor;
      cursor += 1;
      if (nextIndex >= items.length) {
        return;
      }
      await worker(items[nextIndex]!, nextIndex);
    }
  }

  const poolSize = Math.min(maxWorkers, items.length);
  await Promise.all(Array.from({ length: poolSize }, () => runWorker()));
}

export interface BulkTransferDispatchConfig {
  readonly batchId: string;
  readonly organizationId: string | null;
  readonly matterId: string | null;
  readonly payloadKind: "secret" | "files";
  readonly sharedSecretText: string;
  readonly files: readonly File[];
  readonly ttlSeconds: number;
  readonly burnAfterView: boolean;
  readonly maxDownloads: number | null;
  readonly sharedPin: string;
  readonly requireAttestation: boolean;
  readonly watermarkPreview?: boolean;
  readonly reminderOffsetHours: ReminderOffsetHours | null;
  readonly reminderUseRecipientEmail: boolean;
  readonly reminderFixedEmail: string;
  readonly kek: CryptoKey | null;
  readonly userId: string | null;
  readonly onRowProgress: (update: BulkRowProgress) => void;
}

export async function dispatchBulkTransferRow(
  row: ParsedCsvRecipient,
  config: BulkTransferDispatchConfig,
): Promise<{ transferId: string }> {
  let mtk: Uint8Array<ArrayBuffer> | null = null;
  let serverKeyShare: Uint8Array<ArrayBuffer> | null = null;
  let pinKey: Uint8Array<ArrayBuffer> | null = null;
  let secretBytes: Uint8Array<ArrayBuffer> | null = null;

  config.onRowProgress({ email: row.email, state: "encrypting" });

  try {
    let chunkSource: ChunkByteSource;
    let metadata: TransferMetadata;
    let totalSizeBytes: number;

    if (config.payloadKind === "files") {
      if (config.files.length === 0) {
        throw new Error("Select at least one file to encrypt and send.");
      }
      totalSizeBytes = config.files.reduce((sum, f) => sum + f.size, 0);
      if (config.files.length === 1) {
        const single = config.files[0]!;
        chunkSource = fromBlob(single);
        metadata = {
          version: 1,
          kind: "file",
          filename: single.name,
          mimeType: single.type || "application/octet-stream",
          originalSizeBytes: single.size,
          chunkCount: calculateChunkCount(single.size),
          chunkSizeBytes: CHUNK_SIZE_BYTES,
        };
      } else {
        chunkSource = fromBlobs(config.files);
        metadata = buildBundleManifest(config.files, CHUNK_SIZE_BYTES);
      }
    } else {
      const secretBody = row.note.trim() || config.sharedSecretText.trim();
      if (!secretBody) {
        throw new Error(
          `Provide a shared message or per-row note for ${row.email}.`,
        );
      }
      secretBytes = new Uint8Array(textEncoder.encode(secretBody));
      totalSizeBytes = secretBytes.byteLength;
      chunkSource = fromBytes(secretBytes);
      metadata = {
        version: 1,
        kind: "secret",
        mimeType: "text/plain; charset=utf-8",
        originalSizeBytes: totalSizeBytes,
        chunkCount: calculateChunkCount(totalSizeBytes),
        chunkSizeBytes: CHUNK_SIZE_BYTES,
      };
    }

    const chunkCount = metadata.chunkCount;
    const effectivePin = row.pin.trim() || config.sharedPin.trim();
    let pinSaltB64: string | undefined;
    let pinAuthVerifierB64: string | undefined;
    if (effectivePin.length > 0) {
      if (effectivePin.length < 6) {
        throw new Error(`PIN for ${row.email} must be at least 6 characters.`);
      }
      const pinSalt = generatePinSalt();
      const splitPin = await deriveSplitPinKeys(effectivePin, pinSalt);
      pinKey = splitPin.pinKey;
      pinSaltB64 = encodeBase64Url(pinSalt);
      pinAuthVerifierB64 = encodeBase64Url(splitPin.pinAuthVerifier);
    }

    serverKeyShare = generateServerKeyShare();
    const reminderEmail = config.reminderOffsetHours
      ? (config.reminderUseRecipientEmail
          ? row.email
          : config.reminderFixedEmail.trim())
      : "";

    const initRes = await fetch("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        batch_id: config.batchId,
        chunk_count: chunkCount,
        total_size_bytes: totalSizeBytes,
        ttl_seconds: config.ttlSeconds,
        burn_after_view: config.burnAfterView,
        ...(config.organizationId
          ? { organization_id: config.organizationId }
          : {}),
        ...(config.matterId ? { matter_id: config.matterId } : {}),
        ...(config.burnAfterView
          ? {}
          : config.maxDownloads !== null
            ? { max_downloads: config.maxDownloads }
            : {}),
        delivery_mode: "split_key_email",
        server_key_share: encodeBase64Url(serverKeyShare),
        recipient_email: row.email,
        ...(pinSaltB64 && pinAuthVerifierB64
          ? { pin_salt: pinSaltB64, pin_auth_verifier: pinAuthVerifierB64 }
          : {}),
        require_attestation: config.requireAttestation,
        ...(config.watermarkPreview ? { watermark_preview: true } : {}),
        ...(config.reminderOffsetHours && reminderEmail
          ? {
              reminder_offset_hours: config.reminderOffsetHours,
              reminder_email: reminderEmail,
            }
          : {}),
      }),
    });

    const initJson = (await initRes.json().catch(() => null)) as {
      transfer_uuid?: string;
      upload_urls?: string[];
      error?: string;
      message?: string;
    } | null;

    if (
      !initRes.ok ||
      !initJson?.transfer_uuid ||
      !Array.isArray(initJson.upload_urls) ||
      initJson.upload_urls.length !== chunkCount
    ) {
      throw new Error(
        initJson?.message ??
          initJson?.error ??
          `Failed to initialize transfer for ${row.email}.`,
      );
    }

    const transferUuid = initJson.transfer_uuid;
    mtk = generateMasterTransferKey();
    const { metadataKey, payloadKey } = await deriveTransferKeys(
      mtk,
      transferUuid,
      pinKey ?? undefined,
      serverKeyShare,
    );
    const encryptedMetadata = await encryptMetadata(
      metadata,
      metadataKey,
      transferUuid,
    );

    config.onRowProgress({
      email: row.email,
      state: "uploading",
      transferId: transferUuid,
    });

    await uploadEncryptedChunksParallel({
      source: chunkSource,
      payloadKey,
      transferUuid,
      chunkCount,
      uploadUrls: initJson.upload_urls,
      concurrency: 2,
    });

    let encryptedSenderLabel: string | undefined;
    if (config.kek && config.userId) {
      const labelText = row.name.trim() || row.email;
      const encryptedLabel = await encryptTransferLabel(
        {
          version: 1,
          label: labelText.slice(0, 120),
          ...(row.note ? { note: row.note.slice(0, 500) } : {}),
          tags: ["bulk-dispatch"],
        },
        config.kek,
        transferUuid,
        config.userId,
      );
      encryptedSenderLabel = encodeBase64Url(encryptedLabel);
    }

    config.onRowProgress({
      email: row.email,
      state: "sending",
      transferId: transferUuid,
    });

    const completeRes = await fetch(`/api/transfers/${transferUuid}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        encrypted_metadata: encodeBase64Url(encryptedMetadata),
        ...(encryptedSenderLabel
          ? { encrypted_sender_label: encryptedSenderLabel }
          : {}),
      }),
    });
    if (!completeRes.ok) {
      const err = (await completeRes.json().catch(() => null)) as {
        error?: string;
      } | null;
      throw new Error(
        err?.error ?? `Failed to finalize transfer for ${row.email}.`,
      );
    }

    const encodedKeyA = encodeMasterTransferKey(mtk);
    const emailRes = await fetch(`/api/transfers/${transferUuid}/send-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient_email: row.email,
        key_a: encodedKeyA,
      }),
    });
    if (!emailRes.ok) {
      const err = (await emailRes.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;
      throw new Error(
        err?.message ??
          err?.error ??
          `Failed to email handoff link to ${row.email}.`,
      );
    }

    config.onRowProgress({
      email: row.email,
      state: "sent",
      transferId: transferUuid,
    });
    return { transferId: transferUuid };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Dispatch failed.";
    config.onRowProgress({
      email: row.email,
      state: "failed",
      error: message,
    });
    throw error;
  } finally {
    if (mtk) mtk.fill(0);
    if (serverKeyShare) serverKeyShare.fill(0);
    if (pinKey) pinKey.fill(0);
    if (secretBytes) secretBytes.fill(0);
  }
}

export interface BulkDropboxInviteConfig {
  readonly batchId: string;
  readonly strategy: "shared" | "per_client";
  readonly sharedDropboxId: string | null;
  readonly dropboxTitle: string;
  readonly organizationId: string | null;
  readonly matterId: string | null;
  readonly maxSizeBytes: number;
  readonly maxSubmissions: number;
  readonly ttlSeconds: number;
  readonly quorumThreshold: number | null;
  readonly intakeSchema: readonly DropboxIntakeField[];
  readonly checklistSlots?: readonly ChecklistSlotDefinition[];
  readonly customNote: string;
  readonly onRowProgress: (update: BulkRowProgress) => void;
}

export async function dispatchBulkDropboxInviteRow(
  row: ParsedCsvRecipient,
  config: BulkDropboxInviteConfig,
): Promise<{ dropboxId: string }> {
  config.onRowProgress({ email: row.email, state: "sending" });
  try {
    let targetDropboxId = config.sharedDropboxId;

    if (config.strategy === "per_client") {
      // Zero-knowledge rule: keep dropbox.title neutral without storing client names server-side.
      const createBoxRes = await fetch("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batch_id: config.batchId,
          title: config.dropboxTitle.trim(),
          organization_id: config.organizationId,
          ...(config.matterId ? { matter_id: config.matterId } : {}),
          ...(config.organizationId && config.quorumThreshold !== null
            ? { quorum_threshold: config.quorumThreshold }
            : {}),
          max_size_bytes: config.maxSizeBytes,
          max_submissions: config.maxSubmissions,
          ttl_seconds: config.ttlSeconds,
          ...(config.intakeSchema.length > 0
            ? { intake_schema: config.intakeSchema }
            : {}),
          ...(config.checklistSlots && config.checklistSlots.length > 0
            ? { checklist_slots: config.checklistSlots }
            : {}),
        }),
      });
      const createBoxJson = (await createBoxRes.json().catch(() => null)) as {
        dropbox?: { id: string };
        error?: string;
        message?: string;
      } | null;
      if (!createBoxRes.ok || !createBoxJson?.dropbox?.id) {
        throw new Error(
          createBoxJson?.message ??
            createBoxJson?.error ??
            `Failed to create client dropbox for ${row.email}.`,
        );
      }
      targetDropboxId = createBoxJson.dropbox.id;
    }

    if (!targetDropboxId) {
      throw new Error("Target dropbox identifier is missing.");
    }

    const noteForInvite =
      row.note.trim() || config.customNote.trim() || undefined;
    const inviteRes = await fetch(`/api/batches/${config.batchId}/invite`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient_email: row.email,
        dropbox_id: targetDropboxId,
        ...(noteForInvite ? { custom_note: noteForInvite.slice(0, 300) } : {}),
      }),
    });
    const inviteJson = (await inviteRes.json().catch(() => null)) as {
      error?: string;
      message?: string;
    } | null;

    if (!inviteRes.ok) {
      throw new Error(
        inviteJson?.message ??
          inviteJson?.error ??
          `Failed to send invite to ${row.email}.`,
      );
    }

    config.onRowProgress({
      email: row.email,
      state: "sent",
      dropboxId: targetDropboxId,
    });
    return { dropboxId: targetDropboxId };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invite dispatch failed.";
    config.onRowProgress({
      email: row.email,
      state: "failed",
      error: message,
    });
    throw error;
  }
}
