export class StorageCorsOriginError extends Error {
  readonly storageOrigin: string;
  resumeState?: {
    mtk: Uint8Array<ArrayBuffer>;
    initJson: {
      transfer_uuid: string;
      expires_at: string;
      upload_urls: string[];
    };
    nextChunkIndex: number;
  };
  constructor(storageOrigin: string, message: string);
}

export function testConnection(params: {
  serverOrigin: string;
  apiKey: string;
}): Promise<{
  ok: boolean;
  mode?: "read_write" | "write_only";
  message: string;
}>;

export function createEncryptedTransfer(params: {
  serverOrigin: string;
  apiKey: string;
  mode: "secret" | "files";
  secretText?: string;
  files?: readonly File[];
  ttlSeconds?: number;
  burnAfterView?: boolean;
  onProgress?: (progress: {
    phase: "init" | "encrypting" | "completing";
    completedChunks: number;
    totalChunks: number;
    uploadedBytes: number;
    totalBytes: number;
  }) => void;
  resumeState?: StorageCorsOriginError["resumeState"] | null;
}): Promise<{
  transferUuid: string;
  expiresAt: string;
  url: string;
  burnAfterView: boolean;
}>;
