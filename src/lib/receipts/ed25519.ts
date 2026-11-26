import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto";
import {
  buildCompliancePackSigningInput,
  type CompliancePackPayload,
  type SignedCompliancePackEnvelope,
} from "@/lib/receipts/compliance-pack";
import {
  buildReceiptSigningInput,
  computeReceiptKeyId,
  type RoomShreddingReceipt,
  type SignedAttestationEnvelope,
  type SignedRoomReceiptEnvelope,
  type SignedTransferReceiptEnvelope,
  type TransferAttestationReceipt,
  type TransferShreddingReceipt,
} from "@/lib/receipts/verify";

const PLACEHOLDER_RECEIPT_KEY =
  "replace-with-base64url-pkcs8-ed25519-private-key";
// RFC 8410 Ed25519 PKCS#8 private key DER header wrapping a 32-byte raw seed
const ED25519_PKCS8_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);

export interface ReceiptSigningKeyPair {
  readonly keyId: string;
  readonly rawPublicKeyB64u: string;
  readonly spkiPublicKeyB64u: string;
  readonly privateKey: CryptoKey;
}

function isLocalAppEnvironment(
  env: Record<string, string | undefined>,
): boolean {
  if (env.NODE_ENV !== "production") {
    return true;
  }
  const appUrl = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!appUrl) return false;
  try {
    const host = new URL(appUrl).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

function loadPkcs8DerBytes(
  env: Record<string, string | undefined>,
): Uint8Array<ArrayBuffer> {
  const configured = env.RECEIPT_SIGNING_PRIVATE_KEY?.trim();
  if (configured && configured !== PLACEHOLDER_RECEIPT_KEY) {
    return decodeBase64Url(configured);
  }

  if (!isLocalAppEnvironment(env)) {
    throw new Error(
      "RECEIPT_SIGNING_PRIVATE_KEY must be set in production.",
    );
  }

  const devPepper = env.IP_HASH_PEPPER?.trim() || "gateward-dev-receipt-pepper";
  const seed = createHash("sha256")
    .update(`gateward-dev-ed25519-receipt-seed:${devPepper}`, "utf8")
    .digest();
  const der = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
  const copy = new Uint8Array(der.byteLength);
  copy.set(der);
  return copy;
}

export async function loadReceiptSigningKeyPair(
  env: Record<string, string | undefined> = process.env,
): Promise<ReceiptSigningKeyPair> {
  const pkcs8Der = loadPkcs8DerBytes(env);
  const nodePrivKey = createPrivateKey({
    key: Buffer.from(pkcs8Der),
    format: "der",
    type: "pkcs8",
  });
  if (nodePrivKey.asymmetricKeyType !== "ed25519") {
    throw new Error("RECEIPT_SIGNING_PRIVATE_KEY must be an Ed25519 PKCS#8 key.");
  }

  const nodePubDer = createPublicKey(nodePrivKey).export({
    format: "der",
    type: "spki",
  }) as Buffer;
  const rawPubBytes = new Uint8Array(nodePubDer.subarray(nodePubDer.byteLength - 32));
  const spkiBytes = new Uint8Array(nodePubDer);

  const privateKey = await globalThis.crypto.subtle.importKey(
    "pkcs8",
    pkcs8Der,
    { name: "Ed25519" },
    false,
    ["sign"],
  );
  const keyId = await computeReceiptKeyId(rawPubBytes);

  return {
    keyId,
    rawPublicKeyB64u: encodeBase64Url(rawPubBytes),
    spkiPublicKeyB64u: encodeBase64Url(spkiBytes),
    privateKey,
  };
}

export async function getReceiptPublicKeyInfo(
  env: Record<string, string | undefined> = process.env,
) {
  const loaded = await loadReceiptSigningKeyPair(env);
  return {
    key_id: loaded.keyId,
    algorithm: "Ed25519" as const,
    public_key_raw: loaded.rawPublicKeyB64u,
    public_key_spki: loaded.spkiPublicKeyB64u,
  };
}

/**
 * Signs a canonical transfer lifecycle/shredding receipt with Gateward's server Ed25519 key.
 */
export async function signTransferReceipt(
  input: Omit<TransferShreddingReceipt, "key_id">,
  env: Record<string, string | undefined> = process.env,
): Promise<SignedTransferReceiptEnvelope> {
  const loaded = await loadReceiptSigningKeyPair(env);
  const receipt: TransferShreddingReceipt = {
    ...input,
    key_id: loaded.keyId,
  };
  const signingInput = buildReceiptSigningInput(receipt);
  const sigBuf = await globalThis.crypto.subtle.sign(
    "Ed25519",
    loaded.privateKey,
    signingInput,
  );
  return {
    receipt,
    algorithm: "Ed25519",
    key_id: loaded.keyId,
    public_key: loaded.rawPublicKeyB64u,
    signature: encodeBase64Url(new Uint8Array(sigBuf)),
  };
}

/**
 * Signs a canonical exchange room shredding receipt with Gateward's server Ed25519 key.
 */
export async function signRoomReceipt(
  input: Omit<RoomShreddingReceipt, "key_id">,
  env: Record<string, string | undefined> = process.env,
): Promise<SignedRoomReceiptEnvelope> {
  const loaded = await loadReceiptSigningKeyPair(env);
  const receipt: RoomShreddingReceipt = {
    ...input,
    key_id: loaded.keyId,
  };
  const signingInput = buildReceiptSigningInput(receipt);
  const sigBuf = await globalThis.crypto.subtle.sign(
    "Ed25519",
    loaded.privateKey,
    signingInput,
  );
  return {
    receipt,
    algorithm: "Ed25519",
    key_id: loaded.keyId,
    public_key: loaded.rawPublicKeyB64u,
    signature: encodeBase64Url(new Uint8Array(sigBuf)),
  };
}

/**
 * Signs a canonical recipient attestation certificate (`gateward-attestation-v1`)
 * with Gateward's server Ed25519 key.
 */
export async function signTransferAttestation(
  input: Omit<TransferAttestationReceipt, "key_id">,
  env: Record<string, string | undefined> = process.env,
): Promise<SignedAttestationEnvelope> {
  const loaded = await loadReceiptSigningKeyPair(env);
  const receipt: TransferAttestationReceipt = {
    ...input,
    key_id: loaded.keyId,
  };
  const signingInput = buildReceiptSigningInput(receipt);
  const sigBuf = await globalThis.crypto.subtle.sign(
    "Ed25519",
    loaded.privateKey,
    signingInput,
  );
  return {
    receipt,
    algorithm: "Ed25519",
    key_id: loaded.keyId,
    public_key: loaded.rawPublicKeyB64u,
    signature: encodeBase64Url(new Uint8Array(sigBuf)),
  };
}

/**
 * Signs a canonical Auditor Compliance Pack (`gateward-compliance-pack-v1`)
 * with Gateward's server Ed25519 key.
 */
export async function signCompliancePack(
  input: Omit<CompliancePackPayload, "key_id">,
  env: Record<string, string | undefined> = process.env,
): Promise<SignedCompliancePackEnvelope> {
  const loaded = await loadReceiptSigningKeyPair(env);
  const pack: CompliancePackPayload = {
    ...input,
    key_id: loaded.keyId,
  };
  const signingInput = buildCompliancePackSigningInput(pack);
  const sigBuf = await globalThis.crypto.subtle.sign(
    "Ed25519",
    loaded.privateKey,
    signingInput,
  );
  return {
    pack,
    algorithm: "Ed25519",
    key_id: loaded.keyId,
    public_key: loaded.rawPublicKeyB64u,
    signature: encodeBase64Url(new Uint8Array(sigBuf)),
  };
}
