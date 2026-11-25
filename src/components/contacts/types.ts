import type { BundleFileEntry } from "@/lib/crypto";

export type ContactsTabId = "contacts" | "invites" | "drops";
export type PayloadMode = "secret" | "file";
export type ExpirationPresetId = "24h" | "burn" | "1h" | "3d" | "7d";

export interface ExpirationPreset {
  id: ExpirationPresetId;
  label: string;
  ttlSeconds: number;
  burnAfterView: boolean;
}

export const EXPIRATION_PRESETS: readonly ExpirationPreset[] = [
  { id: "24h", label: "24 hours (Default)", ttlSeconds: 86400, burnAfterView: false },
  { id: "burn", label: "Burn After Viewing (1 reveal)", ttlSeconds: 604800, burnAfterView: true },
  { id: "1h", label: "1 hour", ttlSeconds: 3600, burnAfterView: false },
  { id: "3d", label: "3 days", ttlSeconds: 259200, burnAfterView: false },
  { id: "7d", label: "7 days (Max)", ttlSeconds: 604800, burnAfterView: false },
];

export interface RevealedContactSecret {
  transferId: string;
  senderEmail: string | null;
  text: string;
  burnedOnReveal: boolean;
}

export interface DecryptedContactBundle {
  transferId: string;
  senderEmail: string | null;
  burnedOnReveal: boolean;
  files: BundleFileEntry[];
  totalSizeBytes: number;
  chunks: Uint8Array<ArrayBuffer>[];
}
