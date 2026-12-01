import type { BundleFileEntry, IntakeResponseEntry } from "@/lib/crypto";
import { parseExtensionInputCsv } from "@/lib/dropboxes/format-hints";
import { validateRenamePattern } from "@/lib/dropboxes/rename-pattern";
import type { ChecklistSlotDefinition } from "@/lib/dropboxes/validation";

export const SIZE_OPTIONS = [
  { label: "50 MB", bytes: 50 * 1024 * 1024 },
  { label: "100 MB (Free max)", bytes: 100 * 1024 * 1024 },
  { label: "512 MB", bytes: 512 * 1024 * 1024 },
  { label: "2 GB (Pro max)", bytes: 2 * 1024 * 1024 * 1024 },
  { label: "5 GB (Team max)", bytes: 5 * 1024 * 1024 * 1024 },
] as const;

export const TTL_OPTIONS = [
  { label: "24 hours", seconds: 86400 },
  { label: "3 days", seconds: 259200 },
  { label: "7 days (Free max)", seconds: 604800 },
  { label: "30 days (Pro/Team)", seconds: 2_592_000 },
] as const;

export type DropboxTabId = "active" | "inbound" | "quorum" | "templates";

export interface DropboxIntakeDraft {
  label: string;
  kind: "text" | "textarea";
  required: boolean;
}

export interface ChecklistSlotDraft {
  slotKey?: string;
  label: string;
  description: string;
  instructions?: string;
  acceptedExtensionsInput?: string;
  strictExtensions?: boolean;
  renamePattern?: string;
  required: boolean;
}

export function normalizeChecklistDraftsToPayload(
  drafts: readonly ChecklistSlotDraft[],
): ChecklistSlotDefinition[] {
  const seenKeys = new Set<string>();
  const result: ChecklistSlotDefinition[] = [];

  for (let idx = 0; idx < drafts.length; idx++) {
    const draft = drafts[idx]!;
    const label = draft.label.trim();
    if (!label) continue;

    const baseKey =
      draft.slotKey?.trim().toLowerCase() ||
      label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 32) ||
      `slot_${idx + 1}`;
    let slotKey = baseKey.replace(/[^a-z0-9_]/g, "_").slice(0, 32) || `slot_${idx + 1}`;
    if (seenKeys.has(slotKey)) {
      slotKey = `${slotKey.slice(0, 34)}_${idx + 1}`;
    }
    seenKeys.add(slotKey);

    const description = draft.description.trim();
    const instructions = draft.instructions?.trim() ?? "";
    const acceptedExtensions = parseExtensionInputCsv(
      draft.acceptedExtensionsInput ?? "",
    );
    const renameCheck = validateRenamePattern(draft.renamePattern);

    result.push({
      slot_key: slotKey,
      label,
      ...(description ? { description } : {}),
      ...(instructions ? { instructions } : {}),
      ...(acceptedExtensions.length > 0
        ? { accepted_extensions: acceptedExtensions }
        : {}),
      ...(draft.strictExtensions ? { strict_extensions: true } : {}),
      ...(renameCheck.ok && renameCheck.pattern
        ? { rename_pattern: renameCheck.pattern }
        : {}),
      required: draft.required,
    });
  }

  return result;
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
  matterId?: string | null;
  dropboxTitle?: string | null;
  dropboxRenamePattern?: string | null;
  checklistSlotKey?: string | null;
  checklistSlotLabel?: string | null;
  checklistSlotRenamePattern?: string | null;
  submittedAtIso?: string;
}
