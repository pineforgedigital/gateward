import type { BundleFileEntry, IntakeResponseEntry } from "@/lib/crypto";

export const SIZE_OPTIONS = [
  { label: "50 MiB", bytes: 50 * 1024 * 1024 },
  { label: "100 MiB (Free Max)", bytes: 100 * 1024 * 1024 },
  { label: "512 MiB", bytes: 512 * 1024 * 1024 },
  { label: "2 GiB", bytes: 2 * 1024 * 1024 * 1024 },
  { label: "5 GiB (Pro Max)", bytes: 5 * 1024 * 1024 * 1024 },
] as const;

export const TTL_OPTIONS = [
  { label: "24 hours", seconds: 86400 },
  { label: "3 days", seconds: 259200 },
  { label: "7 days (Max)", seconds: 604800 },
] as const;

export type DropboxTabId = "active" | "inbound" | "quorum" | "templates";

export interface DropboxIntakeDraft {
  label: string;
  kind: "text" | "textarea";
  required: boolean;
}

export interface CeremonyApprovalItem {
  approver_user_id: string;
  approver_email: string;
  share_index: number;
  created_at: string;
}

export interface CeremonySummary {
  id: string;
  initiator_user_id: string;
  initiator_email: string;
  ceremony_public_key: string;
  required_shares: number;
  valid_total_shares: number;
  approvals: CeremonyApprovalItem[];
  expires_at: string;
}

export interface MyQuorumEnvelope {
  ephemeral_public_key: string;
  wrapped_share: string;
  share_index: number;
  recipient_key_version: number;
}

export interface TransferCeremonyState {
  loading: boolean;
  error: string | null;
  myEnvelope: MyQuorumEnvelope | null;
  ceremonies: CeremonySummary[];
}

export interface DecryptedDropboxBundle {
  transferId: string;
  files: BundleFileEntry[];
  totalSizeBytes: number;
  chunks: Uint8Array<ArrayBuffer>[];
  intakeResponses?: IntakeResponseEntry[];
}
