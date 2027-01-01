import {
  ACCOUNT_KDF_ITERATIONS,
  deriveSplitPasswordKeys,
  deriveSplitPasswordRawKek,
  generateKdfSalt,
  unwrapPrivateKeyWithKek,
  wrapPrivateKeyWithKek,
} from "./account";
import { GatewardCryptoError } from "./constants";
import { decodeBase64Url, encodeBase64Url } from "./encoding";
import {
  decryptBatchLabel,
  decryptTransferLabel,
  encryptBatchLabel,
  encryptTransferLabel,
} from "./labels";
import { decryptPersonalMatterMeta, encryptPersonalMatterMeta } from "./matters";

export interface LabeledTransferInput {
  readonly id: string;
  readonly encrypted_sender_label: string;
}

export interface PersonalMatterInput {
  readonly id: string;
  readonly encrypted_matter_meta: string;
}

export interface VersionedUserKeyInput {
  readonly version: number;
  readonly status: string;
  readonly encrypted_private_key: string;
}

export interface RewrappedTransferLabel {
  readonly transfer_id: string;
  readonly encrypted_sender_label: string;
}

export interface RewrappedPersonalMatter {
  readonly matter_id: string;
  readonly encrypted_matter_meta: string;
}

export interface LabeledBatchInput {
  readonly id: string;
  readonly encrypted_batch_label: string;
}

export interface RewrappedBatchLabel {
  readonly batch_id: string;
  readonly encrypted_batch_label: string;
}

export interface RewrappedUserKey {
  readonly version: number;
  readonly encrypted_private_key: string;
}

export interface PreparedPasswordRotation {
  readonly currentAuthVerifierB64u: string;
  readonly newKdfSaltB64u: string;
  readonly newAuthVerifierB64u: string;
  readonly newEncryptedPrivateKeyB64u: string;
  readonly rewrappedLabels: readonly RewrappedTransferLabel[];
  readonly rewrappedMatters: readonly RewrappedPersonalMatter[];
  readonly rewrappedBatches: readonly RewrappedBatchLabel[];
  readonly rewrappedUserKeys: readonly RewrappedUserKey[];
  readonly newKek: CryptoKey;
  readonly privateKeyPkcs8: Uint8Array<ArrayBuffer>;
  readonly privateKeysByVersion: ReadonlyMap<number, Uint8Array<ArrayBuffer>>;
}

export interface PreparedUnlockedPasswordRotation {
  readonly newKdfSaltB64u: string;
  readonly newAuthVerifierB64u: string;
  readonly newEncryptedPrivateKeyB64u: string;
  readonly rewrappedLabels: readonly RewrappedTransferLabel[];
  readonly rewrappedMatters: readonly RewrappedPersonalMatter[];
  readonly rewrappedBatches: readonly RewrappedBatchLabel[];
  readonly rewrappedUserKeys: readonly RewrappedUserKey[];
  readonly newKek: CryptoKey;
  readonly privateKeyPkcs8: Uint8Array<ArrayBuffer>;
  readonly privateKeysByVersion: ReadonlyMap<number, Uint8Array<ArrayBuffer>>;
}

/**
 * Unwraps historical keys, existing encrypted labels, and KEK-encrypted personal matters
 * using an already-unlocked vault `currentKek` (e.g., WebAuthn Passkey PRF) and re-wraps
 * every secret locally under a fresh 600k PBKDF2 salt & KEK without requiring old password.
 */
export async function preparePasswordRotationFromUnlockedVault(params: {
  userId: string;
  currentKek: CryptoKey;
  activePrivateKeyPkcs8: Uint8Array<ArrayBuffer>;
  newPassword: string;
  labeledTransfers: readonly LabeledTransferInput[];
  personalMatters?: readonly PersonalMatterInput[];
  labeledBatches?: readonly LabeledBatchInput[];
  userKeys?: readonly VersionedUserKeyInput[];
  iterations?: number;
}): Promise<PreparedUnlockedPasswordRotation> {
  const {
    userId,
    currentKek,
    activePrivateKeyPkcs8,
    newPassword,
    labeledTransfers,
    personalMatters = [],
    labeledBatches = [],
    userKeys = [],
    iterations = ACCOUNT_KDF_ITERATIONS,
  } = params;

  const activeCopy = new Uint8Array(activePrivateKeyPkcs8);
  const privateKeysByVersion = new Map<number, Uint8Array<ArrayBuffer>>();
  try {
    const decryptableEntries = userKeys.filter(
      (k) => k.status === "active" || k.status === "decrypt_only",
    );
    for (const entry of decryptableEntries) {
    try {
      const unwrapped = await unwrapPrivateKeyWithKek(
        decodeBase64Url(entry.encrypted_private_key),
        currentKek,
      );
      privateKeysByVersion.set(entry.version, unwrapped);
    } catch {
      if (entry.status === "active") {
        privateKeysByVersion.set(entry.version, new Uint8Array(activeCopy));
      } else {
        throw new GatewardCryptoError(
          "INVALID_KEY",
          `Unable to unwrap historical identity key v${entry.version} with current vault KEK.`,
        );
      }
    }
  }

  const [decryptedLabels, decryptedMatters, decryptedBatches] = await Promise.all([
    Promise.all(
      labeledTransfers.map(async (item) => ({
        id: item.id,
        payload: await decryptTransferLabel(
          decodeBase64Url(item.encrypted_sender_label),
          currentKek,
          item.id,
          userId,
        ),
      })),
    ),
    Promise.all(
      personalMatters.map(async (item) => ({
        id: item.id,
        payload: await decryptPersonalMatterMeta(
          decodeBase64Url(item.encrypted_matter_meta),
          currentKek,
          item.id,
          userId,
        ),
      })),
    ),
    Promise.all(
      labeledBatches.map(async (item) => ({
        id: item.id,
        payload: await decryptBatchLabel(
          decodeBase64Url(item.encrypted_batch_label),
          currentKek,
          item.id,
          userId,
        ),
      })),
    ),
  ]);

  const newSalt = generateKdfSalt();
  const newSplit = await deriveSplitPasswordRawKek(
    newPassword,
    newSalt,
    iterations,
  );
  try {
    const newEncryptedPrivateKey = await wrapPrivateKeyWithKek(
      activeCopy,
      newSplit.kek,
    );
    const rewrappedUserKeys: RewrappedUserKey[] = await Promise.all(
      Array.from(privateKeysByVersion.entries()).map(
        async ([version, privBytes]) => {
          const rewrapped = await wrapPrivateKeyWithKek(privBytes, newSplit.kek);
          return {
            version,
            encrypted_private_key: encodeBase64Url(rewrapped),
          };
        },
      ),
    );
    const rewrappedLabels: RewrappedTransferLabel[] = await Promise.all(
      decryptedLabels.map(async (item) => {
        const rewrapped = await encryptTransferLabel(
          item.payload,
          newSplit.kek,
          item.id,
          userId,
        );
        return {
          transfer_id: item.id,
          encrypted_sender_label: encodeBase64Url(rewrapped),
        };
      }),
    );
    const rewrappedMatters: RewrappedPersonalMatter[] = await Promise.all(
      decryptedMatters.map(async (item) => {
        const rewrapped = await encryptPersonalMatterMeta(
          item.payload,
          newSplit.kek,
          item.id,
          userId,
        );
        return {
          matter_id: item.id,
          encrypted_matter_meta: encodeBase64Url(rewrapped),
        };
      }),
    );
    const rewrappedBatches: RewrappedBatchLabel[] = await Promise.all(
      decryptedBatches.map(async (item) => {
        const rewrapped = await encryptBatchLabel(
          item.payload,
          newSplit.kek,
          item.id,
          userId,
        );
        return {
          batch_id: item.id,
          encrypted_batch_label: encodeBase64Url(rewrapped),
        };
      }),
    );

    return {
      newKdfSaltB64u: encodeBase64Url(newSalt),
      newAuthVerifierB64u: encodeBase64Url(newSplit.authVerifier),
      newEncryptedPrivateKeyB64u: encodeBase64Url(newEncryptedPrivateKey),
      rewrappedLabels,
      rewrappedMatters,
      rewrappedBatches,
      rewrappedUserKeys,
      newKek: newSplit.kek,
      privateKeyPkcs8: activeCopy,
      privateKeysByVersion,
    };
  } finally {
    newSplit.rawKek.fill(0);
  }
  } catch (err) {
    activeCopy.fill(0);
    for (const keyBytes of privateKeysByVersion.values()) {
      keyBytes.fill(0);
    }
    throw err;
  }
}

/**
 * Unwraps the caller's X25519 private key(s) (active + historical `decrypt_only` versions),
 * KEK-encrypted dashboard labels, and KEK-encrypted personal matters under the current
 * password's KEK, then atomically re-wraps every secret under a fresh 600k PBKDF2 salt & KEK.
 */
export async function preparePasswordChangeRotation(params: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  currentKdfSaltB64: string;
  currentEncryptedPrivateKeyB64: string;
  labeledTransfers: readonly LabeledTransferInput[];
  personalMatters?: readonly PersonalMatterInput[];
  labeledBatches?: readonly LabeledBatchInput[];
  userKeys?: readonly VersionedUserKeyInput[];
  iterations?: number;
}): Promise<PreparedPasswordRotation> {
  const {
    userId,
    currentPassword,
    newPassword,
    currentKdfSaltB64,
    currentEncryptedPrivateKeyB64,
    labeledTransfers,
    personalMatters = [],
    labeledBatches = [],
    userKeys = [],
    iterations = ACCOUNT_KDF_ITERATIONS,
  } = params;

  if (currentPassword === newPassword) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "New password must differ from your current password.",
    );
  }

  const oldSalt = decodeBase64Url(currentKdfSaltB64);
  const oldWrappedPrivateKey = decodeBase64Url(currentEncryptedPrivateKeyB64);
  const oldSplit = await deriveSplitPasswordKeys(
    currentPassword,
    oldSalt,
    iterations,
  );
  const privateKeyPkcs8 = await unwrapPrivateKeyWithKek(
    oldWrappedPrivateKey,
    oldSplit.kek,
  );
  const privateKeysByVersion = new Map<number, Uint8Array<ArrayBuffer>>();
  try {
    const decryptableEntries = userKeys.filter(
      (k) => k.status === "active" || k.status === "decrypt_only",
    );
    for (const entry of decryptableEntries) {
    const unwrapped = await unwrapPrivateKeyWithKek(
      decodeBase64Url(entry.encrypted_private_key),
      oldSplit.kek,
    );
    privateKeysByVersion.set(entry.version, unwrapped);
  }

  const [decryptedLabels, decryptedMatters, decryptedBatches] = await Promise.all([
    Promise.all(
      labeledTransfers.map(async (item) => ({
        id: item.id,
        payload: await decryptTransferLabel(
          decodeBase64Url(item.encrypted_sender_label),
          oldSplit.kek,
          item.id,
          userId,
        ),
      })),
    ),
    Promise.all(
      personalMatters.map(async (item) => ({
        id: item.id,
        payload: await decryptPersonalMatterMeta(
          decodeBase64Url(item.encrypted_matter_meta),
          oldSplit.kek,
          item.id,
          userId,
        ),
      })),
    ),
    Promise.all(
      labeledBatches.map(async (item) => ({
        id: item.id,
        payload: await decryptBatchLabel(
          decodeBase64Url(item.encrypted_batch_label),
          oldSplit.kek,
          item.id,
          userId,
        ),
      })),
    ),
  ]);

  const newSalt = generateKdfSalt();
  const newSplit = await deriveSplitPasswordRawKek(
    newPassword,
    newSalt,
    iterations,
  );
  try {
    const newEncryptedPrivateKey = await wrapPrivateKeyWithKek(
      privateKeyPkcs8,
      newSplit.kek,
    );
    const rewrappedUserKeys: RewrappedUserKey[] = await Promise.all(
      Array.from(privateKeysByVersion.entries()).map(
        async ([version, privBytes]) => {
          const rewrapped = await wrapPrivateKeyWithKek(privBytes, newSplit.kek);
          return {
            version,
            encrypted_private_key: encodeBase64Url(rewrapped),
          };
        },
      ),
    );
    const rewrappedLabels: RewrappedTransferLabel[] = await Promise.all(
      decryptedLabels.map(async (item) => {
        const rewrapped = await encryptTransferLabel(
          item.payload,
          newSplit.kek,
          item.id,
          userId,
        );
        return {
          transfer_id: item.id,
          encrypted_sender_label: encodeBase64Url(rewrapped),
        };
      }),
    );
    const rewrappedMatters: RewrappedPersonalMatter[] = await Promise.all(
      decryptedMatters.map(async (item) => {
        const rewrapped = await encryptPersonalMatterMeta(
          item.payload,
          newSplit.kek,
          item.id,
          userId,
        );
        return {
          matter_id: item.id,
          encrypted_matter_meta: encodeBase64Url(rewrapped),
        };
      }),
    );
    const rewrappedBatches: RewrappedBatchLabel[] = await Promise.all(
      decryptedBatches.map(async (item) => {
        const rewrapped = await encryptBatchLabel(
          item.payload,
          newSplit.kek,
          item.id,
          userId,
        );
        return {
          batch_id: item.id,
          encrypted_batch_label: encodeBase64Url(rewrapped),
        };
      }),
    );

    return {
      currentAuthVerifierB64u: encodeBase64Url(oldSplit.authVerifier),
      newKdfSaltB64u: encodeBase64Url(newSalt),
      newAuthVerifierB64u: encodeBase64Url(newSplit.authVerifier),
      newEncryptedPrivateKeyB64u: encodeBase64Url(newEncryptedPrivateKey),
      rewrappedLabels,
      rewrappedMatters,
      rewrappedBatches,
      rewrappedUserKeys,
      newKek: newSplit.kek,
      privateKeyPkcs8,
      privateKeysByVersion,
    };
  } finally {
    oldSplit.authVerifier.fill(0);
    newSplit.rawKek.fill(0);
  }
  } catch (err) {
    oldSplit.authVerifier.fill(0);
    privateKeyPkcs8.fill(0);
    for (const keyBytes of privateKeysByVersion.values()) {
      keyBytes.fill(0);
    }
    throw err;
  }
}
