import type { BundleFileEntry, TransferMetadata } from "@/lib/crypto";
import type { TransferTelemetrySnapshot } from "@/lib/transfers/resilient-transfer";

export type RevealViewState =
  | { kind: "initializing" }
  | { kind: "missing_key" }
  | { kind: "unavailable" }
  | { kind: "embargoed"; availableAt: string }
  | { kind: "ready" }
  | {
      kind: "decrypting";
      completedChunks: number;
      totalChunks: number;
      label: string;
      telemetry?: TransferTelemetrySnapshot | null;
    }
  | {
      kind: "download_interrupted";
      completedChunks: number;
      totalChunks: number;
      message: string;
    }
  | {
      kind: "revealed_secret";
      secretText: string;
      metadata: TransferMetadata;
      burnAfterView: boolean;
      maxDownloads: number | null;
      downloadsRemaining: number | null;
      watermarkPreview: boolean;
      requireFenceView: boolean;
      revealedAtIso: string;
    }
  | {
      kind: "revealed_files";
      storage: "ram" | "opfs";
      files: BundleFileEntry[];
      chunks: Uint8Array<ArrayBuffer>[] | null;
      opfsFile: File | null;
      tempFilename: string | null;
      opfsWarning: string | null;
      metadata: TransferMetadata;
      burnAfterView: boolean;
      maxDownloads: number | null;
      downloadsRemaining: number | null;
      watermarkPreview: boolean;
      requireFenceView: boolean;
      revealedAtIso: string;
    }
  | { kind: "error"; message: string };

export interface RevealApiResponse {
  transfer_uuid: string;
  delivery_mode?: "magic_link" | "split_key_email";
  encrypted_metadata: string;
  server_key_share?: string;
  chunk_count: number;
  total_size_bytes: number;
  burn_after_view: boolean;
  max_downloads?: number | null;
  downloads_remaining?: number | null;
  is_final_download?: boolean;
  burn_token?: string;
  sender_public_key?: string;
  ack_token?: string;
  ack_submitted?: boolean;
  require_attestation?: boolean;
  required_attestation_count?: number;
  attestation_count?: number;
  attest_token?: string;
  attestation_submitted?: boolean;
  attestations?: Array<{
    receipt: {
      version: "gateward-attestation-v1";
      transfer_id: string;
      payload_sha256_hex: string;
      statement_text: string;
      signer_label: string | null;
      attested_at: string;
      issued_at: string;
      key_id: string;
      attestation_step?: number;
      required_attestation_count?: number;
      previous_attestation_hash?: string | null;
    };
    algorithm: "Ed25519";
    key_id: string;
    public_key: string;
    signature: string;
  }>;
  watermark_preview?: boolean;
  require_fence_view?: boolean;
  expires_at: string;
  download_urls: string[];
}
