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
import { decryptTransferLabel, encryptTransferLabel } from "./labels";

export interface LabeledTransferInput {
  readonly id: string;
  readonly encrypted_sender_label: string;
}

export interface RewrappedTransferLabel {
  readonly transfer_id: string;
  readonly encrypted_sender_label: string;
}

export interface PreparedPasswordRotation {
  readonly currentAuthVerifierB64u: string;
  readonly newKdfSaltB64u: string;
  readonly newAuthVerifierB64u: string;
  readonly newEncryptedPrivateKeyB64u: string;
  readonly rewrappedLabels: readonly RewrappedTransferLabel[];
  readonly newKek: CryptoKey;
  readonly privateKeyPkcs8: Uint8Array<ArrayBuffer>;
}

/**
 * Unwraps the caller's X25519 private key and all existing KEK-encrypted dashboard labels
 * under the current password's KEK, then atomically re-wraps every secret under a fresh
 * 600k PBKDF2 salt & KEK for authenticated password rotation.
 */
export async function preparePasswordChangeRotation(params: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  currentKdfSaltB64: string;
  currentEncryptedPrivateKeyB64: string;
  labeledTransfers: readonly LabeledTransferInput[];
  iterations?: number;
}): Promise<PreparedPasswordRotation> {
  const {
    userId,
    currentPassword,
    newPassword,
    currentKdfSaltB64,
    currentEncryptedPrivateKeyB64,
    labeledTransfers,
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

  const decryptedLabels = await Promise.all(
    labeledTransfers.map(async (item) => ({
      id: item.id,
      payload: await decryptTransferLabel(
        decodeBase64Url(item.encrypted_sender_label),
        oldSplit.kek,
        item.id,
        userId,
      ),
    })),
  );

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

    return {
      currentAuthVerifierB64u: encodeBase64Url(oldSplit.authVerifier),
      newKdfSaltB64u: encodeBase64Url(newSalt),
      newAuthVerifierB64u: encodeBase64Url(newSplit.authVerifier),
      newEncryptedPrivateKeyB64u: encodeBase64Url(newEncryptedPrivateKey),
      rewrappedLabels,
      newKek: newSplit.kek,
      privateKeyPkcs8,
    };
  } finally {
    oldSplit.authVerifier.fill(0);
    newSplit.rawKek.fill(0);
  }
}
