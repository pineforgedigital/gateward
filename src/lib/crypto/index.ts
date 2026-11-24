export {
  AES_GCM_IV_BYTES,
  AES_GCM_OVERHEAD_BYTES,
  AES_GCM_TAG_BITS,
  AES_GCM_TAG_BYTES,
  CHUNK_SIZE_BYTES,
  GatewardCryptoError,
  type GatewardCryptoErrorCode,
  HKDF_INFO_METADATA,
  HKDF_INFO_PAYLOAD,
  MAX_CHUNK_INDEX,
  MTK_BYTES,
} from "./constants";

export { decodeBase64Url, encodeBase64Url } from "./encoding";

export {
  decodeMasterTransferKey,
  deriveTransferKeys,
  encodeMasterTransferKey,
  generateMasterTransferKey,
  generateServerKeyShare,
  SERVER_KEY_SHARE_BYTES,
  type TransferSubkeys,
} from "./keys";

export {
  buildBundleManifest,
  type BundleFileEntry,
  decryptMetadata,
  encryptMetadata,
  type IntakeResponseEntry,
  MAX_BUNDLE_FILES,
  MAX_BUNDLE_FILENAME_CHARS,
  MAX_INTAKE_FIELDS,
  MAX_INTAKE_KEY_CHARS,
  MAX_INTAKE_LABEL_CHARS,
  MAX_INTAKE_VALUE_CHARS,
  normalizeTransferFiles,
  sanitizeBundleFilename,
  type TransferBundleMetadata,
  type TransferKind,
  type TransferMetadata,
  type TransferMetadataV1,
} from "./metadata";

export {
  buildRecipientAckAad,
  decryptRecipientAck,
  type DeterministicAckOptions,
  type EncryptedRecipientAck,
  encryptRecipientAck,
  HKDF_INFO_RECIPIENT_ACK,
  RECIPIENT_ACK_AAD_PREFIX,
  RECIPIENT_ACK_MAX_CHARS,
  RECIPIENT_ACK_MAX_UTF8_BYTES,
  RECIPIENT_ACK_MAX_WIRE_BYTES,
  RECIPIENT_ACK_MIN_WIRE_BYTES,
} from "./ack";

export {
  buildTransferLabelAad,
  decryptTransferLabel,
  encryptTransferLabel,
  TRANSFER_LABEL_MAX_CHARS,
  TRANSFER_MAX_TAGS,
  TRANSFER_NOTE_MAX_CHARS,
  TRANSFER_TAG_MAX_CHARS,
  type TransferLabelPayload,
} from "./labels";

export {
  buildChunkAad,
  calculateChunkCount,
  type ChunkByteSource,
  type ChunkDecryptParams,
  type ChunkEncryptParams,
  collectDecryptedBytes,
  decryptChunk,
  decryptChunks,
  type DecryptChunksOptions,
  type DecryptedChunk,
  decryptTextSecret,
  encryptChunk,
  encryptChunks,
  type EncryptChunksOptions,
  type EncryptedChunk,
  encryptTextSecret,
  extractFileSlices,
  fromBlob,
  fromBlobs,
  fromBytes,
  fromMultiSource,
  zeroByteBuffers,
} from "./chunks";

export {
  ACCOUNT_KDF_ITERATIONS,
  ACCOUNT_KDF_SALT_BYTES,
  ACCOUNT_KEK_AAD,
  ACCOUNT_KEK_BYTES,
  ACCOUNT_RECOVERY_AAD,
  AUTH_VERIFIER_BYTES,
  computePublicKeyFingerprint,
  computeRecoveryProof,
  deriveSplitPasswordKeys,
  deriveSplitPasswordRawKek,
  formatRecoveryKey,
  generateIdentityKeyPair,
  generateKdfSalt,
  generateRecoveryKey,
  type GeneratedRecoveryKey,
  type IdentityKeyPair,
  importIdentityPrivateKey,
  parseRecoveryKey,
  RECOVERY_KEY_BYTES,
  type RewrappedAccountKeys,
  rewrapPrivateKeyWithNewPassword,
  type SplitPasswordKeys,
  type SplitPasswordRawKeys,
  unwrapPrivateKeyWithKek,
  unwrapPrivateKeyWithRecoveryKey,
  wrapPrivateKeyWithKek,
  wrapPrivateKeyWithRecoveryKey,
  X25519_PUBLIC_KEY_BYTES,
} from "./account";

export {
  type LabeledTransferInput,
  type PreparedPasswordRotation,
  preparePasswordChangeRotation,
  type RewrappedTransferLabel,
} from "./password-change";

export {
  buildPrfVaultAad,
  derivePrfVaultWrapKey,
  generatePrfSalt,
  HKDF_INFO_PRF_VAULT,
  PRF_OUTPUT_BYTES,
  PRF_SALT_BYTES,
  PRF_VAULT_AAD_PREFIX,
  PRF_VAULT_BUNDLE_VERSION,
  unwrapVaultBundleWithPrf,
  wrapVaultBundleWithPrf,
} from "./prf";

export {
  buildMemberWrapAad,
  HKDF_INFO_MTK_WRAP,
  HKDF_INFO_MTK_WRAP_MEMBER,
  type RecipientPublicKeyInput,
  unwrapMtkForMember,
  unwrapMtkForRecipient,
  WRAPPED_MTK_BYTES,
  wrapMtkForMember,
  wrapMtkForRecipient,
  wrapMtkForRecipients,
  type WrappedMemberMtkResult,
  type WrappedMtkResult,
} from "./asymmetric";

export {
  deriveSplitPinKeys,
  generatePinSalt,
  PIN_AUTH_VERIFIER_BYTES,
  PIN_KDF_ITERATIONS,
  PIN_KEY_BYTES,
  PIN_SALT_BYTES,
  type SplitPinKeys,
} from "./pin";
