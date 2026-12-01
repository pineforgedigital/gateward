export interface AcceptedContactTarget {
  contactUserId: string;
  email: string;
  publicKey: string;
  keyVersion: number;
  fingerprintVerified: boolean;
}

export type PayloadMode = "secret" | "file";
export type DeliveryChannel = "magic_link" | "email";
export type ExpirationPresetId = "24h" | "burn" | "1h" | "3d" | "7d" | "30d";

export interface ExpirationPreset {
  id: ExpirationPresetId;
  label: string;
  description: string;
  ttlSeconds: number;
  burnAfterView: boolean;
}

export const EXPIRATION_PRESETS: readonly ExpirationPreset[] = [
  {
    id: "24h",
    label: "24 hours",
    description: "Standard auto-delete window",
    ttlSeconds: 86400,
    burnAfterView: false,
  },
  {
    id: "burn",
    label: "Delete after viewing",
    description: "1 open · deletes at 7d if unopened",
    ttlSeconds: 604800,
    burnAfterView: true,
  },
  {
    id: "1h",
    label: "1 hour",
    description: "Shortest delivery window",
    ttlSeconds: 3600,
    burnAfterView: false,
  },
  {
    id: "3d",
    label: "3 days",
    description: "Extended client window",
    ttlSeconds: 259200,
    burnAfterView: false,
  },
  {
    id: "7d",
    label: "7 days",
    description: "Standard 1-week window",
    ttlSeconds: 604800,
    burnAfterView: false,
  },
  {
    id: "30d",
    label: "30 days",
    description: "Extended Pro/Team window",
    ttlSeconds: 2_592_000,
    burnAfterView: false,
  },
];

export const UNDO_SEND_SECONDS = 15;

export type PendingUndoSend =
  | {
      kind: "split_key_email";
      transferUuid: string;
      recipientEmail: string;
      keyABase64Url: string;
      expiresAt: string;
      burnAfterView: boolean;
      pinProtected: boolean;
    }
  | {
      kind: "contact_drop";
      transferUuid: string;
      recipientEmail: string;
      ephemeralPublicKey: string;
      wrappedMtk: string;
      recipientKeyVersion: number;
      encryptedMetadata: string;
      encryptedSenderLabel?: string;
      expiresAt: string;
      burnAfterView: boolean;
    };

export type CompletedTransfer =
  | {
      channel: "magic_link";
      shareUrl: string;
      transferUuid: string;
      expiresAt: string;
      burnAfterView: boolean;
      pinProtected: boolean;
    }
  | {
      channel: "split_key_email" | "contact_drop";
      recipientEmail: string;
      transferUuid: string;
      expiresAt: string;
      burnAfterView: boolean;
      pinProtected: boolean;
      emailQueued?: boolean;
    };
