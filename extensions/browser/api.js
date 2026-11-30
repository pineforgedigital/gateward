import {
  buildBundleManifest,
  buildSecretMetadata,
  buildSingleFileMetadata,
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  deriveTransferKeys,
  encodeBase64Url,
  encodeMasterTransferKey,
  encryptChunk,
  encryptMetadata,
  fromBlobs,
  fromBytes,
  generateMasterTransferKey,
  zeroBytes,
} from "./crypto.js";

const utf8Encoder = new TextEncoder();

export class StorageCorsOriginError extends Error {
  constructor(storageOrigin, message) {
    super(message);
    this.name = "StorageCorsOriginError";
    this.storageOrigin = storageOrigin;
  }
}

async function parseErrorMessage(response, fallback) {
  try {
    const text = await response.text();
    if (!text) return fallback;
    try {
      const json = JSON.parse(text);
      if (json && typeof json.error === "string" && json.error.trim()) {
        return json.error.trim();
      }
    } catch {
      return text.slice(0, 200);
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Tests reachability of the Gateward server and validates the scoped `gw_live_*` API key.
 */
export async function testConnection({ serverOrigin, apiKey }) {
  if (!apiKey) {
    return {
      ok: false,
      message: "Enter a scoped gw_live_... API key first.",
    };
  }

  let healthRes;
  try {
    healthRes = await fetch(`${serverOrigin}/api/health`, {
      method: "GET",
      credentials: "omit",
    });
  } catch {
    return {
      ok: false,
      message: `Unable to reach ${serverOrigin}. Check server URL and host permission.`,
    };
  }

  if (!healthRes.ok && healthRes.status >= 500) {
    return {
      ok: false,
      message: `Server health check returned HTTP ${healthRes.status}.`,
    };
  }

  let authRes;
  try {
    authRes = await fetch(`${serverOrigin}/api/transfers?limit=1`, {
      method: "GET",
      credentials: "omit",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
  } catch {
    return {
      ok: false,
      message: `Failed to verify API key against ${serverOrigin}.`,
    };
  }

  if (authRes.ok) {
    return {
      ok: true,
      mode: "read_write",
      message: "Connected — API key verified.",
    };
  }

  let errJson = null;
  try {
    errJson = await authRes.json();
  } catch {
    errJson = null;
  }

  if (
    authRes.status === 403 &&
    errJson &&
    errJson.code === "INSUFFICIENT_SCOPE" &&
    errJson.required_scope === "transfers:read"
  ) {
    return {
      ok: true,
      mode: "write_only",
      message:
        "Connected — API key verified (write-only transfers:write scope, ready to send).",
    };
  }

  if (authRes.status === 401) {
    return {
      ok: false,
      message:
        (errJson && typeof errJson.error === "string" && errJson.error) ||
        "Invalid, expired, or revoked API key.",
    };
  }

  return {
    ok: false,
    message:
      (errJson && typeof errJson.error === "string" && errJson.error) ||
      `Verification failed (HTTP ${authRes.status}).`,
  };
}

/**
 * Calls POST /api/transfers/init using Bearer API key auth.
 */
export async function initTransfer({
  serverOrigin,
  apiKey,
  chunkCount,
  totalSizeBytes,
  ttlSeconds,
  burnAfterView,
}) {
  const response = await fetch(`${serverOrigin}/api/transfers/init`, {
    method: "POST",
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      chunk_count: chunkCount,
      total_size_bytes: totalSizeBytes,
      ttl_seconds: ttlSeconds,
      burn_after_view: burnAfterView,
      delivery_mode: "magic_link",
    }),
  });

  if (!response.ok) {
    const msg = await parseErrorMessage(
      response,
      `Transfer initialization failed (HTTP ${response.status}).`,
    );
    throw new Error(msg);
  }

  return response.json();
}

/**
 * Uploads an encrypted wire chunk to a presigned storage URL with retry.
 */
export async function uploadChunkWithRetry(
  uploadUrl,
  wireBytes,
  serverOrigin,
) {
  const maxAttempts = 3;
  const targetOrigin = new URL(uploadUrl).origin;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const bodyCopy = new Uint8Array(wireBytes);
    try {
      const res = await fetch(uploadUrl, {
        method: "PUT",
        credentials: "omit",
        headers: { "Content-Type": "application/octet-stream" },
        body: bodyCopy,
      });
      if (res.ok) {
        return;
      }
      if (attempt === maxAttempts) {
        throw new Error(`Chunk upload failed (HTTP ${res.status}).`);
      }
    } catch (err) {
      if (err instanceof TypeError && targetOrigin !== serverOrigin) {
        throw new StorageCorsOriginError(
          targetOrigin,
          `Upload to storage origin ${targetOrigin} was blocked. Grant temporary upload access for ${targetOrigin} and retry.`,
        );
      }
      if (attempt === maxAttempts) {
        throw err instanceof Error
          ? err
          : new Error("Network error while uploading encrypted chunk.");
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
  }
}

/**
 * Calls POST /api/transfers/[id]/complete with Base64URL-encoded encrypted metadata.
 */
export async function completeTransfer({
  serverOrigin,
  apiKey,
  transferUuid,
  encryptedMetadataB64u,
}) {
  const response = await fetch(
    `${serverOrigin}/api/transfers/${transferUuid}/complete`,
    {
      method: "POST",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        encrypted_metadata: encryptedMetadataB64u,
      }),
    },
  );

  if (!response.ok) {
    const msg = await parseErrorMessage(
      response,
      `Transfer completion failed (HTTP ${response.status}).`,
    );
    throw new Error(msg);
  }

  return response.json();
}

/**
 * Encrypts a text secret or 1..50 files strictly in browser RAM and creates a Gateward /d/<id>#<key> link.
 * All MTK and plaintext buffers are zeroed in try/finally (unless caller retains RAM-only resume state for a storage-origin retry).
 */
export async function createEncryptedTransfer({
  serverOrigin,
  apiKey,
  mode,
  secretText = "",
  files = [],
  ttlSeconds = 86400,
  burnAfterView = false,
  onProgress,
  resumeState = null,
}) {
  let secretBytes = null;
  let mtk = resumeState ? resumeState.mtk : generateMasterTransferKey();
  let retainResumeMtk = false;

  try {
    let chunkSource;
    let metadata;
    let totalSizeBytes;
    let chunkCount;

    if (mode === "secret") {
      secretBytes = utf8Encoder.encode(secretText);
      totalSizeBytes = secretBytes.byteLength;
      chunkCount = calculateChunkCount(totalSizeBytes, CHUNK_SIZE_BYTES);
      chunkSource = fromBytes(secretBytes);
      metadata = buildSecretMetadata(totalSizeBytes, CHUNK_SIZE_BYTES);
    } else if (mode === "files") {
      if (!files || files.length === 0) {
        throw new Error("Select at least one file to encrypt.");
      }
      if (files.length === 1) {
        const singleFile = files[0];
        totalSizeBytes = singleFile.size;
        chunkCount = calculateChunkCount(totalSizeBytes, CHUNK_SIZE_BYTES);
        chunkSource = fromBlobs([singleFile]);
        metadata = buildSingleFileMetadata(singleFile, CHUNK_SIZE_BYTES);
      } else {
        metadata = buildBundleManifest(files, CHUNK_SIZE_BYTES);
        totalSizeBytes = metadata.originalSizeBytes;
        chunkCount = metadata.chunkCount;
        chunkSource = fromBlobs(files);
      }
    } else {
      throw new Error("Unsupported transfer mode.");
    }

    onProgress?.({
      phase: "init",
      completedChunks: 0,
      totalChunks: chunkCount,
      uploadedBytes: 0,
      totalBytes: totalSizeBytes,
    });

    const initJson = resumeState
      ? resumeState.initJson
      : await initTransfer({
          serverOrigin,
          apiKey,
          chunkCount,
          totalSizeBytes,
          ttlSeconds,
          burnAfterView,
        });

    if (
      !Array.isArray(initJson.upload_urls) ||
      initJson.upload_urls.length !== chunkCount
    ) {
      throw new Error("Server returned an unexpected number of upload URLs.");
    }

    const keys = await deriveTransferKeys(mtk, initJson.transfer_uuid);
    const startChunk = resumeState ? resumeState.nextChunkIndex : 0;

    if (chunkSource.size === 0) {
      onProgress?.({
        phase: "encrypting",
        completedChunks: 0,
        totalChunks: 1,
        uploadedBytes: 0,
        totalBytes: 0,
      });
      const encrypted = await encryptChunk({
        plaintext: new Uint8Array(0),
        payloadKey: keys.payloadKey,
        transferUuid: initJson.transfer_uuid,
        chunkIndex: 0,
        isLastChunk: true,
      });
      try {
        await uploadChunkWithRetry(
          initJson.upload_urls[0],
          encrypted,
          serverOrigin,
        );
      } catch (err) {
        if (err instanceof StorageCorsOriginError) {
          retainResumeMtk = true;
          err.resumeState = { mtk, initJson, nextChunkIndex: 0 };
        }
        throw err;
      }
      onProgress?.({
        phase: "encrypting",
        completedChunks: 1,
        totalChunks: 1,
        uploadedBytes: 0,
        totalBytes: 0,
      });
    } else {
      for (let chunkIndex = startChunk; chunkIndex < chunkCount; chunkIndex++) {
        const start = chunkIndex * CHUNK_SIZE_BYTES;
        const end = Math.min(start + CHUNK_SIZE_BYTES, chunkSource.size);
        const slice = await chunkSource.slice(start, end);
        let encrypted;
        try {
          encrypted = await encryptChunk({
            plaintext: slice,
            payloadKey: keys.payloadKey,
            transferUuid: initJson.transfer_uuid,
            chunkIndex,
            isLastChunk: chunkIndex === chunkCount - 1,
          });
        } finally {
          zeroBytes(slice);
        }

        try {
          await uploadChunkWithRetry(
            initJson.upload_urls[chunkIndex],
            encrypted,
            serverOrigin,
          );
        } catch (err) {
          if (err instanceof StorageCorsOriginError) {
            retainResumeMtk = true;
            err.resumeState = { mtk, initJson, nextChunkIndex: chunkIndex };
          }
          throw err;
        }

        onProgress?.({
          phase: "encrypting",
          completedChunks: chunkIndex + 1,
          totalChunks: chunkCount,
          uploadedBytes: end,
          totalBytes: totalSizeBytes,
        });
      }
    }

    onProgress?.({
      phase: "completing",
      completedChunks: chunkCount,
      totalChunks: chunkCount,
      uploadedBytes: totalSizeBytes,
      totalBytes: totalSizeBytes,
    });

    const encryptedMetadata = await encryptMetadata(
      metadata,
      keys.metadataKey,
      initJson.transfer_uuid,
    );

    await completeTransfer({
      serverOrigin,
      apiKey,
      transferUuid: initJson.transfer_uuid,
      encryptedMetadataB64u: encodeBase64Url(encryptedMetadata),
    });

    const url = `${serverOrigin}/d/${initJson.transfer_uuid}#${encodeMasterTransferKey(mtk)}`;
    return {
      transferUuid: initJson.transfer_uuid,
      expiresAt: initJson.expires_at,
      url,
      burnAfterView,
    };
  } finally {
    if (secretBytes) {
      zeroBytes(secretBytes);
    }
    if (!retainResumeMtk) {
      zeroBytes(mtk);
    }
  }
}
