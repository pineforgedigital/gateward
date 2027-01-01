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
  if (env.ALLOW_LOCAL_PROD_AUDIT?.trim().toLowerCase() !== "true") {
    return false;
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
  try {
    const copy = new Uint8Array(der.byteLength);
    copy.set(der);
    return copy;
  } finally {
    seed.fill(0);
    der.fill(0);
  }
}

export async function loadReceiptSigningKeyPair(
  env: Record<string, string | undefined> = process.env,
): Promise<ReceiptSigningKeyPair> {
  const pkcs8Der = loadPkcs8DerBytes(env);
  try {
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
  } finally {
    pkcs8Der.fill(0);
  }
}

export interface PublishedReceiptPublicKeyInfo {
  readonly key_id: string;
  readonly algorithm: "Ed25519";
  readonly status: "active" | "retired";
  readonly public_key_raw: string;
  readonly public_key_spki: string;
}

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export async function parseEd25519PublicKeyB64u(
  rawOrSpkiB64u: string,
): Promise<Omit<PublishedReceiptPublicKeyInfo, "status">> {
  const decoded = decodeBase64Url(rawOrSpkiB64u.trim());
  const spkiDer =
    decoded.byteLength === 32
      ? Buffer.concat([ED25519_SPKI_PREFIX, decoded])
      : Buffer.from(decoded);
  const pubKeyObj = createPublicKey({
    key: spkiDer,
    format: "der",
    type: "spki",
  });
  if (pubKeyObj.asymmetricKeyType !== "ed25519") {
    throw new Error("Previous receipt public key must be Ed25519.");
  }
  const exportedSpki = pubKeyObj.export({
    format: "der",
    type: "spki",
  }) as Buffer;
  const rawPubBytes = new Uint8Array(
    exportedSpki.subarray(exportedSpki.byteLength - 32),
  );
  const spkiBytes = new Uint8Array(exportedSpki);
  const keyId = await computeReceiptKeyId(rawPubBytes);
  return {
    key_id: keyId,
    algorithm: "Ed25519",
    public_key_raw: encodeBase64Url(rawPubBytes),
    public_key_spki: encodeBase64Url(spkiBytes),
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
 * Returns the active receipt signing public key followed by any configured retired
 * public keys (`RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS`) for zero-downtime rotation.
 */
export async function getPublishedReceiptPublicKeys(
  env: Record<string, string | undefined> = process.env,
): Promise<PublishedReceiptPublicKeyInfo[]> {
  const active = await getReceiptPublicKeyInfo(env);
  const keys: PublishedReceiptPublicKeyInfo[] = [
    { ...active, status: "active" },
  ];
  const seenKeyIds = new Set<string>([active.key_id]);

  const rawPrevious = env.RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS?.trim();
  if (!rawPrevious) {
    return keys;
  }

  for (const entry of rawPrevious.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const parsed = await parseEd25519PublicKeyB64u(trimmed);
    if (!seenKeyIds.has(parsed.key_id)) {
      seenKeyIds.add(parsed.key_id);
      keys.push({ ...parsed, status: "retired" });
    }
  }

  return keys;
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
