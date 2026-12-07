import { z } from "zod";

export type LiveTransferStatus =
  | "active"
  | "viewed"
  | "expired"
  | "burned"
  | "pending";

export type TransferFilterStatus = "all" | LiveTransferStatus;

export interface EncryptedAcknowledgementItem {
  ephemeralPublicKey: string;
  encryptedAck: string;
  createdAt: string;
}

export interface TransferAttestationSummary {
  payloadSha256Hex: string;
  signerLabel: string | null;
  attestedAt: string;
}

export interface DashboardTransferItem {
  id: string;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  deliveryMode: "magic_link" | "split_key_email";
  emailSentAt: string | null;
  encryptedSenderLabel: string | null;
  canEditLabel: boolean;
  chunkCount: number;
  totalSizeBytes: number;
  burnAfterView: boolean;
  maxDownloads: number | null;
  downloadCount: number;
  availableAt: string | null;
  status: string;
  liveStatus: LiveTransferStatus;
  expiresAt: string;
  storagePurgedAt: string | null;
  createdAt: string;
  organizationId?: string | null;
  matterId?: string | null;
  effectiveMaxTtlSeconds?: number;
  acknowledgement: EncryptedAcknowledgementItem | null;
  requireAttestation?: boolean;
  requiredAttestationCount?: number;
  attestationCount?: number;
  attestation?: TransferAttestationSummary | null;
}

export const transferListQuerySchema = z.object({
  status: z
    .enum(["all", "active", "viewed", "expired", "burned", "pending"])
    .default("all"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/**
 * Computes the effective live status for display and filtering without modifying DB rows.
 */
export function computeLiveTransferStatus(
  input: {
    status: string;
    downloadCount: number;
    expiresAt: Date;
  },
  now: Date = new Date(),
): LiveTransferStatus {
  if (input.status === "burned") {
    return "burned";
  }
  if (
    input.status === "expired" ||
    input.expiresAt.getTime() <= now.getTime()
  ) {
    return "expired";
  }
  if (input.status === "pending") {
    return "pending";
  }
  if (input.downloadCount > 0) {
    return "viewed";
  }
  return "active";
}

/**
 * Checks whether a transfer's live status matches a dashboard filter tab.
 * Selecting `active` includes both `active` and `viewed` unexpired transfers.
 */
export function matchesStatusFilter(
  liveStatus: LiveTransferStatus,
  filter: TransferFilterStatus,
): boolean {
  if (filter === "all") {
    return true;
  }
  if (filter === "active") {
    return liveStatus === "active" || liveStatus === "viewed";
  }
  return liveStatus === filter;
}

/**
 * Formats the remaining TTL until `expiresAtIso` relative to `nowMs`.
 */
export function formatRemainingTime(
  expiresAtIso: string,
  nowMs: number,
): string {
  const diffMs = new Date(expiresAtIso).getTime() - nowMs;
  if (diffMs <= 0) {
    return "Expired";
  }

  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) {
    return "< 1m left";
  }
  if (totalMinutes < 60) {
    return `${totalMinutes}m left`;
  }

  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    return remMinutes > 0
      ? `${totalHours}h ${remMinutes}m left`
      : `${totalHours}h left`;
  }

  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days}d ${remHours}h left` : `${days}d left`;
}
