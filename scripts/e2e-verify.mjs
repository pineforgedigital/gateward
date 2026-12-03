import assert from "node:assert/strict";
import { execFileSync, execSync, spawn } from "node:child_process";
import { createHmac, webcrypto } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { Pool } = require("pg");
const {
  S3Client,
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} = require("@aws-sdk/client-s3");

const PORT = Number(process.env.E2E_PORT ?? 3001);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://gateward:gateward_dev_password@localhost:5432/gateward";
const S3_ENDPOINT = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const S3_BUCKET = process.env.S3_BUCKET ?? "gateward-transfers";
const S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID ?? "gateward_minio";
const S3_SECRET_ACCESS_KEY =
  process.env.S3_SECRET_ACCESS_KEY ?? "gateward_minio_dev_password";
const IP_HASH_PEPPER =
  process.env.IP_HASH_PEPPER ??
  "e2e-dev-test-pepper-00000000000000000000000000000000";
const CRON_SECRET =
  process.env.CRON_SECRET ??
  "e2e-dev-cron-secret-000000000000000000000000000000";
const MAILPIT_API_URL =
  process.env.MAILPIT_API_URL ?? "http://127.0.0.1:8025";
const SMTP_HOST = process.env.SMTP_HOST ?? "127.0.0.1";
const SMTP_PORT = process.env.SMTP_PORT ?? "1025";
const SMTP_SECURE = process.env.SMTP_SECURE ?? "false";
const SMTP_FROM =
  process.env.SMTP_FROM ?? "Gateward <noreply@gateward.dev>";

const subtle = webcrypto.subtle;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const VALID_PNG_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function b64uEncode(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

function b64uDecode(str) {
  return new Uint8Array(Buffer.from(str, "base64url"));
}

async function encryptAesGcm(key, plaintext, aad) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
    key,
    plaintext,
  );
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return out;
}

async function decryptAesGcm(key, blob, aad) {
  const iv = blob.subarray(0, 12);
  const ct = blob.subarray(12);
  const pt = await subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
    key,
    ct,
  );
  return new Uint8Array(pt);
}

async function deriveSplitPasswordKeys(password, kdfSalt) {
  const baseKey = await subtle.importKey(
    "raw",
    textEncoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = new Uint8Array(
    await subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: kdfSalt, iterations: 600_000 },
      baseKey,
      512,
    ),
  );
  const authVerifier = new Uint8Array(bits.subarray(0, 32));
  const kek = await subtle.importKey(
    "raw",
    bits.subarray(32, 64),
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { authVerifier, kek };
}

async function createAccountBundle(email, password) {
  const kp = await subtle.generateKey({ name: "X25519" }, true, [
    "deriveBits",
    "deriveKey",
  ]);
  const publicKey = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
  const privateKeyPkcs8 = new Uint8Array(
    await subtle.exportKey("pkcs8", kp.privateKey),
  );
  const kdfSalt = webcrypto.getRandomValues(new Uint8Array(16));
  const { authVerifier, kek } = await deriveSplitPasswordKeys(
    password,
    kdfSalt,
  );
  const encryptedPrivateKey = await encryptAesGcm(
    kek,
    privateKeyPkcs8,
    textEncoder.encode("gateward-v1-account-privkey-kek"),
  );
  const recoveryKeyRaw = webcrypto.getRandomValues(new Uint8Array(32));
  const recKey = await subtle.importKey(
    "raw",
    recoveryKeyRaw,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const recoveryEncryptedPrivateKey = await encryptAesGcm(
    recKey,
    privateKeyPkcs8,
    textEncoder.encode("gateward-v1-account-privkey-recovery"),
  );

  return {
    email,
    password,
    publicKey,
    kdfSalt,
    authVerifier,
    encryptedPrivateKey,
    recoveryKeyRaw,
    recoveryEncryptedPrivateKey,
  };
}

async function unwrapPrivateKeyWithKek(password, kdfSaltB64, encryptedPrivB64) {
  const { kek } = await deriveSplitPasswordKeys(
    password,
    b64uDecode(kdfSaltB64),
  );
  return decryptAesGcm(
    kek,
    b64uDecode(encryptedPrivB64),
    textEncoder.encode("gateward-v1-account-privkey-kek"),
  );
}

async function unwrapPrivateKeyWithRecovery(recoveryKeyRaw, recBlobB64) {
  const recKey = await subtle.importKey(
    "raw",
    recoveryKeyRaw,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  return decryptAesGcm(
    recKey,
    b64uDecode(recBlobB64),
    textEncoder.encode("gateward-v1-account-privkey-recovery"),
  );
}

async function computeRecoveryProof(privateKeyPkcs8, serverEphPub, challengeId) {
  const privKey = await subtle.importKey(
    "pkcs8",
    privateKeyPkcs8,
    { name: "X25519" },
    false,
    ["deriveBits"],
  );
  const pubKey = await subtle.importKey(
    "raw",
    serverEphPub,
    { name: "X25519" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await subtle.deriveBits({ name: "X25519", public: pubKey }, privKey, 256),
  );
  const hmacKey = await subtle.importKey(
    "raw",
    shared,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await subtle.sign("HMAC", hmacKey, textEncoder.encode(challengeId)),
  );
}

async function deriveSplitPinKeys(pin, pinSalt) {
  const baseKey = await subtle.importKey(
    "raw",
    textEncoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = new Uint8Array(
    await subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: pinSalt, iterations: 600_000 },
      baseKey,
      512,
    ),
  );
  return {
    pinAuthVerifier: new Uint8Array(bits.subarray(0, 32)),
    pinKey: new Uint8Array(bits.subarray(32, 64)),
  };
}

async function deriveTransferKeys(mtk, transferUuid, pinKey, serverKeyShare) {
  let ikm = mtk;
  if (serverKeyShare || pinKey) {
    const totalLength =
      mtk.byteLength +
      (serverKeyShare ? serverKeyShare.byteLength : 0) +
      (pinKey ? pinKey.byteLength : 0);
    ikm = new Uint8Array(totalLength);
    let offset = 0;
    ikm.set(mtk, offset);
    offset += mtk.byteLength;
    if (serverKeyShare) {
      ikm.set(serverKeyShare, offset);
      offset += serverKeyShare.byteLength;
    }
    if (pinKey) {
      ikm.set(pinKey, offset);
    }
  }
  const baseKey = await subtle.importKey("raw", ikm, "HKDF", false, [
    "deriveKey",
  ]);
  const [metadataKey, payloadKey] = await Promise.all([
    subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: textEncoder.encode(transferUuid),
        info: textEncoder.encode("gateward-v1-metadata"),
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    ),
    subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: textEncoder.encode(transferUuid),
        info: textEncoder.encode("gateward-v1-payload"),
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    ),
  ]);
  return { metadataKey, payloadKey };
}

async function wrapMtkWithInfo(mtk, recipientPubBytes, saltText, hkdfInfo, aadText) {
  const eph = await subtle.generateKey({ name: "X25519" }, true, [
    "deriveBits",
  ]);
  const ephPub = new Uint8Array(await subtle.exportKey("raw", eph.publicKey));
  const recipientPub = await subtle.importKey(
    "raw",
    recipientPubBytes,
    { name: "X25519" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await subtle.deriveBits(
      { name: "X25519", public: recipientPub },
      eph.privateKey,
      256,
    ),
  );
  const hkdfBase = await subtle.importKey("raw", shared, "HKDF", false, [
    "deriveKey",
  ]);
  const wrapKey = await subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: textEncoder.encode(saltText),
      info: textEncoder.encode(hkdfInfo),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const wrappedMtk = await encryptAesGcm(
    wrapKey,
    mtk,
    textEncoder.encode(aadText),
  );
  return { ephemeralPublicKey: ephPub, wrappedMtk };
}

async function unwrapMtkWithInfo(
  wrappedMtkBytes,
  ephPubBytes,
  recipientPrivPkcs8,
  saltText,
  hkdfInfo,
  aadText,
) {
  const privKey = await subtle.importKey(
    "pkcs8",
    recipientPrivPkcs8,
    { name: "X25519" },
    false,
    ["deriveBits"],
  );
  const ephPub = await subtle.importKey(
    "raw",
    ephPubBytes,
    { name: "X25519" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await subtle.deriveBits({ name: "X25519", public: ephPub }, privKey, 256),
  );
  const hkdfBase = await subtle.importKey("raw", shared, "HKDF", false, [
    "deriveKey",
  ]);
  const wrapKey = await subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: textEncoder.encode(saltText),
      info: textEncoder.encode(hkdfInfo),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  return decryptAesGcm(
    wrapKey,
    wrappedMtkBytes,
    textEncoder.encode(aadText),
  );
}

async function wrapMtkForRecipient(mtk, recipientPubBytes, transferUuid) {
  return wrapMtkWithInfo(
    mtk,
    recipientPubBytes,
    transferUuid,
    "gateward-v1-mtk-wrap",
    transferUuid,
  );
}

async function unwrapMtkForRecipient(
  wrappedMtkBytes,
  ephPubBytes,
  recipientPrivPkcs8,
  transferUuid,
) {
  return unwrapMtkWithInfo(
    wrappedMtkBytes,
    ephPubBytes,
    recipientPrivPkcs8,
    transferUuid,
    "gateward-v1-mtk-wrap",
    transferUuid,
  );
}

async function wrapMtkForMember(
  mtk,
  recipientPubBytes,
  transferUuid,
  recipientUserId,
) {
  return wrapMtkWithInfo(
    mtk,
    recipientPubBytes,
    transferUuid,
    "gateward-v1-mtk-wrap-member",
    `${transferUuid}:${recipientUserId}`,
  );
}

async function unwrapMtkForMember(
  wrappedMtkBytes,
  ephPubBytes,
  recipientPrivPkcs8,
  transferUuid,
  recipientUserId,
) {
  return unwrapMtkWithInfo(
    wrappedMtkBytes,
    ephPubBytes,
    recipientPrivPkcs8,
    transferUuid,
    "gateward-v1-mtk-wrap-member",
    `${transferUuid}:${recipientUserId}`,
  );
}

function buildChunkAad(transferUuid, chunkIndex, isLast) {
  const uuidBytes = textEncoder.encode(transferUuid);
  const aad = new Uint8Array(uuidBytes.byteLength + 5);
  aad.set(uuidBytes, 0);
  const view = new DataView(aad.buffer);
  view.setUint32(uuidBytes.byteLength, chunkIndex, false);
  view.setUint8(uuidBytes.byteLength + 4, isLast ? 1 : 0);
  return aad;
}

function extractCspNonce(cspHeader) {
  const match = /'nonce-([^']+)'/.exec(cspHeader ?? "");
  return match?.[1] ?? null;
}

function countLeadingZeroBits(bytes) {
  let zeroBits = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte === 0) {
      zeroBits += 8;
      continue;
    }
    for (let bit = 7; bit >= 0; bit--) {
      if ((byte & (1 << bit)) === 0) {
        zeroBits += 1;
      } else {
        return zeroBits;
      }
    }
  }
  return zeroBits;
}

async function solvePowChallengeE2E(challenge, difficultyBits) {
  if (difficultyBits <= 0) return "0";
  for (let counter = 0; counter < 5_000_000; counter++) {
    const nonce = counter.toString(16);
    const digest = new Uint8Array(
      await subtle.digest(
        "SHA-256",
        textEncoder.encode(`${challenge}:${nonce}`),
      ),
    );
    if (countLeadingZeroBits(digest) >= difficultyBits) {
      return nonce;
    }
  }
  throw new Error("E2E PoW solver exceeded iteration cap.");
}

async function solvePowHeaders(purpose, forwardedIp = "198.51.100.250") {
  const res = await fetch(
    `${BASE_URL}/api/security/pow-challenge?purpose=${encodeURIComponent(purpose)}`,
    {
      headers: { "x-forwarded-for": forwardedIp },
    },
  );
  assert.equal(res.status, 200, `Failed to fetch PoW challenge (${res.status})`);
  const data = await res.json();
  if (data.difficulty_bits <= 0) return {};
  const nonce = await solvePowChallengeE2E(data.challenge, data.difficulty_bits);
  return {
    "x-gateward-pow-challenge": data.challenge,
    "x-gateward-pow-nonce": nonce,
  };
}

class ClientJar {
  constructor(forwardedIp) {
    this.cookie = "";
    this.forwardedIp = forwardedIp;
  }

  async req(pathName, options = {}) {
    const headers = {
      ...(options.headers ?? {}),
      "x-forwarded-for": this.forwardedIp,
    };
    if (this.cookie) headers.cookie = this.cookie;

    const res = await fetch(`${BASE_URL}${pathName}`, { ...options, headers });
    const setCookie = res.headers.getSetCookie?.() ?? [];
    for (const raw of setCookie) {
      const part = raw.split(";")[0];
      if (part && part.startsWith("gw_session=")) {
        if (part === "gw_session=") {
          this.cookie = "";
        } else {
          this.cookie = part;
        }
      }
    }
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, json, text };
  }
}

async function waitForServerReady() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE_URL}/`);
      if (r.status === 200) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for Next.js server on ${BASE_URL}.`);
}

async function assertS3Present(s3, transferUuid) {
  const head = await s3.send(
    new HeadObjectCommand({
      Bucket: S3_BUCKET,
      Key: `transfers/${transferUuid}/chunk-0`,
    }),
  );
  assert.ok(
    head.$metadata?.httpStatusCode === 200,
    `Expected MinIO chunk-0 for ${transferUuid} to exist before burn`,
  );
}

async function assertS3Gone(s3, transferUuid, chunkCount = 1) {
  for (let c = 0; c < chunkCount; c++) {
    let missing = false;
    try {
      await s3.send(
        new HeadObjectCommand({
          Bucket: S3_BUCKET,
          Key: `transfers/${transferUuid}/chunk-${c}`,
        }),
      );
    } catch {
      missing = true;
    }
    assert.equal(
      missing,
      true,
      `Expected MinIO chunk-${c} for ${transferUuid} to be purged`,
    );
  }
}

async function verifyAuditChainEntries(entries, ownerUserId) {
  const GENESIS = "0".repeat(64);
  const ordered = [...entries].sort((a, b) => a.seq - b.seq);
  let expectedPrev = GENESIS;
  let ownCount = 0;

  for (const entry of ordered) {
    const isOwn = entry.chain_user_id === ownerUserId;
    if (isOwn) {
      assert.equal(
        entry.prev_event_hash,
        expectedPrev,
        `Chain link broken at seq #${entry.seq}`,
      );
    }
    const canonical = [
      "gateward-audit-v1",
      String(entry.seq),
      entry.id,
      entry.transfer_id ?? "",
      entry.actor_user_id ?? "",
      entry.event_type,
      String(entry.ip_hash_prefix ?? "").slice(0, 12),
      new Date(entry.created_at).toISOString(),
      entry.prev_event_hash,
    ].join("|");
    const digest = await subtle.digest(
      "SHA-256",
      textEncoder.encode(canonical),
    );
    const hex = Buffer.from(digest).toString("hex");
    assert.equal(
      entry.event_hash,
      hex,
      `Audit SHA-256 digest mismatch at seq #${entry.seq}`,
    );
    if (isOwn) {
      expectedPrev = entry.event_hash;
      ownCount += 1;
    }
  }
  return ownCount;
}

async function clearMailpitMessages() {
  const res = await fetch(`${MAILPIT_API_URL}/api/v1/messages`, {
    method: "DELETE",
  });
  assert.equal(res.status, 200, "Expected Mailpit delete all messages to succeed");
}

async function listMailpitMessages() {
  const res = await fetch(`${MAILPIT_API_URL}/api/v1/messages`);
  assert.equal(res.status, 200, "Expected Mailpit messages list to succeed");
  const json = await res.json();
  return json.messages ?? [];
}

async function waitForMailpitMessage(toEmail, subjectSubstring) {
  const target = toEmail.toLowerCase();
  const needle = subjectSubstring.toLowerCase();
  for (let i = 0; i < 30; i++) {
    const messages = await listMailpitMessages();
    const match = messages.find((msg) => {
      const recipients = (msg.To ?? []).map((r) => String(r.Address).toLowerCase());
      const subject = String(msg.Subject ?? "").toLowerCase();
      return recipients.includes(target) && subject.includes(needle);
    });
    if (match) {
      const detailRes = await fetch(`${MAILPIT_API_URL}/api/v1/message/${match.ID}`);
      assert.equal(detailRes.status, 200);
      return await detailRes.json();
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(
    `Timed out waiting for Mailpit message to ${toEmail} containing "${subjectSubstring}"`,
  );
}

async function main() {
  const serverStderr = [];
  const server = spawn(
    process.execPath,
    [
      path.join(process.cwd(), "node_modules/next/dist/bin/next"),
      "start",
      "-p",
      String(PORT),
      "-H",
      "127.0.0.1",
    ],
    {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NEXT_PUBLIC_APP_URL: BASE_URL,
        DATABASE_URL,
        S3_ENDPOINT,
        S3_PUBLIC_ENDPOINT: S3_ENDPOINT,
        S3_REGION: process.env.S3_REGION ?? "us-east-1",
        S3_BUCKET,
        S3_ACCESS_KEY_ID,
        S3_SECRET_ACCESS_KEY,
        S3_FORCE_PATH_STYLE: "true",
        IP_HASH_PEPPER,
        CRON_SECRET,
        SMTP_HOST,
        SMTP_PORT,
        SMTP_SECURE,
        SMTP_FROM,
        ENABLE_DEV_BILLING_SIMULATOR: "true",
        ALLOW_DEV_LOOPBACK_WEBHOOKS: "true",
        ALLOW_DEV_LOOPBACK_STORAGE: "true",
        ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE: "true",
        ALLOW_LOCAL_PROD_AUDIT: "true",
        POW_DIFFICULTY_BITS: "8",
        POW_HMAC_SECRET:
          "e2e-dev-pow-hmac-secret-0000000000000000000000000000",
        STRIPE_WEBHOOK_SECRET:
          "whsec_e2e_test_stripe_secret_000000000000000000000000",
        STRIPE_PRICE_PRO: "price_e2e_pro",
        STRIPE_PRICE_TEAM: "price_e2e_team",
        WEBHOOK_SECRET_ENCRYPTION_KEY:
          "e2e-dev-webhook-enc-key-00000000000000000000000000000000",
        BYOS_CREDENTIAL_ENCRYPTION_KEY:
          "e2e-dev-byos-cred-enc-key-00000000000000000000000000000000",
        OPERATOR_EMAILS: "operator-m26@example.com",
      },
    },
  );
  server.stderr.on("data", (d) => serverStderr.push(d.toString()));

  const pool = new Pool({ connectionString: DATABASE_URL });
  const s3 = new S3Client({
    endpoint: S3_ENDPOINT,
    region: process.env.S3_REGION ?? "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: S3_ACCESS_KEY_ID,
      secretAccessKey: S3_SECRET_ACCESS_KEY,
    },
  });

  const createdUserIds = [];
  const createdTransferIds = [];
  const createdDropboxIds = [];
  const createdOrgIds = [];
  const createdBatchIds = [];
  const createdJobIds = [];
  const createdStripeEventIds = [];
  const createdRoomIds = [];
  const createdAbuseReportIds = [];

  try {
    await waitForServerReady();
    await clearMailpitMessages();
    console.log(`[1/29] Server ready at ${BASE_URL}`);

    // 1. Signup + Zero-Knowledge Recovery + Re-Login
    const suffix = Date.now();
    const aliceBundle = await createAccountBundle(
      `e2e-suite-alice-${suffix}@gateward.dev`,
      "AliceInitial!2026#",
    );
    const bobBundle = await createAccountBundle(
      `e2e-suite-bob-${suffix}@gateward.dev`,
      "BobInitial!2026#",
    );

    const alice = new ClientJar("198.51.100.11");
    const bob = new ClientJar("198.51.100.12");

    for (const [jar, bundle] of [
      [alice, aliceBundle],
      [bob, bobBundle],
    ]) {
      const sRes = await jar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", jar.forwardedIp)),
        },
        body: JSON.stringify({
          email: bundle.email,
          auth_verifier: b64uEncode(bundle.authVerifier),
          kdf_salt: b64uEncode(bundle.kdfSalt),
          public_key: b64uEncode(bundle.publicKey),
          encrypted_private_key: b64uEncode(bundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            bundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(sRes.status, 201, `Signup failed: ${sRes.text}`);
      bundle.id = sRes.json.user.id;
      createdUserIds.push(bundle.id);
    }

    // Recovery for Alice
    const recInit = await alice.req("/api/auth/recovery/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: aliceBundle.email }),
    });
    assert.equal(recInit.status, 200);
    const recoveredPriv = await unwrapPrivateKeyWithRecovery(
      aliceBundle.recoveryKeyRaw,
      recInit.json.recovery_encrypted_private_key,
    );
    const recoveryProof = await computeRecoveryProof(
      recoveredPriv,
      b64uDecode(recInit.json.server_ephemeral_public_key),
      recInit.json.challenge_id,
    );
    aliceBundle.password = "AliceRotated!2026#";
    const newKdfSalt = webcrypto.getRandomValues(new Uint8Array(16));
    const newSplit = await deriveSplitPasswordKeys(
      aliceBundle.password,
      newKdfSalt,
    );
    const newWrappedPriv = await encryptAesGcm(
      newSplit.kek,
      recoveredPriv,
      textEncoder.encode("gateward-v1-account-privkey-kek"),
    );
    const recComplete = await alice.req("/api/auth/recovery/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challenge_id: recInit.json.challenge_id,
        recovery_proof: b64uEncode(recoveryProof),
        kdf_salt: b64uEncode(newKdfSalt),
        auth_verifier: b64uEncode(newSplit.authVerifier),
        encrypted_private_key: b64uEncode(newWrappedPriv),
      }),
    });
    assert.equal(recComplete.status, 200);

    // Login Alice with rotated password
    const saltRes = await alice.req("/api/auth/login/salt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: aliceBundle.email }),
    });
    assert.equal(saltRes.status, 200);
    const loginSplit = await deriveSplitPasswordKeys(
      aliceBundle.password,
      b64uDecode(saltRes.json.kdf_salt),
    );
    const loginRes = await alice.req("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: aliceBundle.email,
        auth_verifier: b64uEncode(loginSplit.authVerifier),
      }),
    });
    assert.equal(loginRes.status, 200);
    console.log("[2/29] Signup, ECDH account recovery & split-key login passed");

    // 2. Outbound Magic Link + Bot-Proof Burn After Viewing
    const magicSecret = "magic-link-burn-after-view-payload";
    const magicBytes = textEncoder.encode(magicSecret);
    const initOutbound = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: magicBytes.byteLength,
        ttl_seconds: 86400,
        burn_after_view: true,
      }),
    });
    assert.equal(initOutbound.status, 201);
    const magicId = initOutbound.json.transfer_uuid;
    createdTransferIds.push(magicId);

    const magicMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const magicKeys = await deriveTransferKeys(magicMtk, magicId);
    const magicMeta = await encryptAesGcm(
      magicKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "secret",
          mimeType: "text/plain; charset=utf-8",
          originalSizeBytes: magicBytes.byteLength,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(magicId),
    );
    const magicChunk = await encryptAesGcm(
      magicKeys.payloadKey,
      magicBytes,
      buildChunkAad(magicId, 0, true),
    );
    assert.equal(
      (
        await fetch(initOutbound.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: magicChunk,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await alice.req(`/api/transfers/${magicId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ encrypted_metadata: b64uEncode(magicMeta) }),
        })
      ).status,
      200,
    );

    // Bot-proof GET /d/[id] does not burn
    const botGet = await fetch(`${BASE_URL}/d/${magicId}`);
    assert.equal(botGet.status, 200);

    // Explicit POST /reveal (accountless)
    const anonReveal = new ClientJar("198.51.100.21");
    const rev1 = await anonReveal.req(`/api/transfers/${magicId}/reveal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(rev1.status, 200);
    const revChunk = new Uint8Array(
      await (await fetch(rev1.json.download_urls[0])).arrayBuffer(),
    );
    const decMagic = await decryptAesGcm(
      magicKeys.payloadKey,
      revChunk,
      buildChunkAad(magicId, 0, true),
    );
    assert.equal(textDecoder.decode(decMagic), magicSecret);

    await assertS3Present(s3, magicId);
    assert.ok(rev1.json.burn_token);
    assert.equal(
      (
        await anonReveal.req(`/api/transfers/${magicId}/confirm-burn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ burn_token: rev1.json.burn_token }),
        })
      ).status,
      200,
    );
    await assertS3Gone(s3, magicId);
    assert.equal(
      (
        await anonReveal.req(`/api/transfers/${magicId}/reveal`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })
      ).status,
      410,
    );
    console.log("[3/29] Outbound magic link, bot-proof GET, & burn purge passed");

    // 3. Optional 2FA PIN + 5-Strike Auto-Burn Lockout
    const pinSecret = "pin-protected-2fa-secret";
    const pinBytes = textEncoder.encode(pinSecret);
    const pinSalt = webcrypto.getRandomValues(new Uint8Array(16));
    const goodPin = await deriveSplitPinKeys("739154", pinSalt);
    const initPin = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: pinBytes.byteLength,
        ttl_seconds: 3600,
        burn_after_view: false,
        pin_salt: b64uEncode(pinSalt),
        pin_auth_verifier: b64uEncode(goodPin.pinAuthVerifier),
      }),
    });
    assert.equal(initPin.status, 201);
    const pinTransferId = initPin.json.transfer_uuid;
    createdTransferIds.push(pinTransferId);

    const pinMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const pinKeys = await deriveTransferKeys(
      pinMtk,
      pinTransferId,
      goodPin.pinKey,
    );
    const pinMeta = await encryptAesGcm(
      pinKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "secret",
          mimeType: "text/plain; charset=utf-8",
          originalSizeBytes: pinBytes.byteLength,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(pinTransferId),
    );
    const pinChunk = await encryptAesGcm(
      pinKeys.payloadKey,
      pinBytes,
      buildChunkAad(pinTransferId, 0, true),
    );
    await fetch(initPin.json.upload_urls[0], {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: pinChunk,
    });
    await alice.req(`/api/transfers/${pinTransferId}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ encrypted_metadata: b64uEncode(pinMeta) }),
    });

    const pinRevealJar = new ClientJar("198.51.100.22");
    const goodPinRes = await pinRevealJar.req(
      `/api/transfers/${pinTransferId}/reveal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pin_auth_verifier: b64uEncode(goodPin.pinAuthVerifier),
        }),
      },
    );
    assert.equal(goodPinRes.status, 200);
    const decPinChunk = await decryptAesGcm(
      pinKeys.payloadKey,
      new Uint8Array(
        await (await fetch(goodPinRes.json.download_urls[0])).arrayBuffer(),
      ),
      buildChunkAad(pinTransferId, 0, true),
    );
    assert.equal(textDecoder.decode(decPinChunk), pinSecret);

    const wrongPin = await deriveSplitPinKeys("000000", pinSalt);
    for (let attempt = 1; attempt <= 4; attempt++) {
      const failRes = await pinRevealJar.req(
        `/api/transfers/${pinTransferId}/reveal`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pin_auth_verifier: b64uEncode(wrongPin.pinAuthVerifier),
          }),
        },
      );
      assert.equal(failRes.status, 401);
      assert.equal(failRes.json.attempts_remaining, 5 - attempt);
    }
    const strike5 = await pinRevealJar.req(
      `/api/transfers/${pinTransferId}/reveal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pin_auth_verifier: b64uEncode(wrongPin.pinAuthVerifier),
        }),
      },
    );
    assert.equal(strike5.status, 410);
    await assertS3Gone(s3, pinTransferId);
    console.log("[4/29] 2FA PIN reveal & 5-strike auto-burn lockout passed");

    // 4. B2B Branding + Inbound Dropbox + Branded /d & /u CSP Nonces
    // First confirm Free plan denies custom branding, then upgrade Alice to Pro
    const freeBrandBlock = await alice.req("/api/settings/branding", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        org_name: "Blocked Org",
        brand_accent_hex: "#0F766E",
      }),
    });
    assert.equal(freeBrandBlock.status, 403);
    assert.equal(freeBrandBlock.json.error, "PLAN_UPGRADE_REQUIRED");
    assert.equal(freeBrandBlock.json.code, "CUSTOM_BRANDING_REQUIRED");

    const upgradeAlice = await alice.req("/api/billing/dev-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tier: "pro" }),
    });
    assert.equal(upgradeAlice.status, 200);
    assert.equal(upgradeAlice.json.plan_tier, "pro");

    const badBrand = await alice.req("/api/settings/branding", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        org_name: "Bad",
        brand_logo_url: "javascript:alert(1)",
        brand_accent_hex: "#0F766E",
      }),
    });
    assert.equal(badBrand.status, 400);

    const goodBrand = await alice.req("/api/settings/branding", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        org_name: "Acme Audit Group",
        brand_logo_url: VALID_PNG_DATA_URI,
        brand_accent_hex: "#0f766e",
      }),
    });
    assert.equal(goodBrand.status, 200);

    const dbRes = await alice.req("/api/dropboxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Q4 Client Docs",
        max_size_bytes: 1024 * 1024,
        max_submissions: 5,
        ttl_seconds: 86400,
      }),
    });
    assert.equal(dbRes.status, 201);
    const dropboxId = dbRes.json.dropbox.id;
    createdDropboxIds.push(dropboxId);

    // Verify /u/[id] CSP nonce + branding & public API branding
    const uPageRes = await fetch(`${BASE_URL}/u/${dropboxId}`);
    assert.equal(uPageRes.status, 200);
    const uNonce = extractCspNonce(
      uPageRes.headers.get("content-security-policy"),
    );
    assert.ok(uNonce);
    const uHtml = await uPageRes.text();
    assert.ok(uHtml.includes("Acme Audit Group"));
    assert.ok(
      uHtml.includes(
        `<style nonce="${uNonce}">:root { --brand-accent: #0F766E; --color-accent: #0F766E; }</style>`,
      ),
    );

    const pubDb = await (
      await fetch(`${BASE_URL}/api/dropboxes/${dropboxId}/public`)
    ).json();
    assert.equal(pubDb.branding.org_name, "Acme Audit Group");

    // Unavailable transfer/dropbox must never leak branding
    const deadUuid = "00000000-0000-4000-8000-000000000000";
    assert.equal(
      (await (await fetch(`${BASE_URL}/d/${deadUuid}`)).text()).includes(
        "Acme Audit Group",
      ),
      false,
    );

    // Accountless upload to /u/[id] and owner decrypt via /decrypt-inbound
    const inboundPlain = textEncoder.encode("inbound-client-tax-pdf-bytes");
    const dbInit = await (
      await fetch(`${BASE_URL}/api/dropboxes/${dropboxId}/init`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "198.51.100.31",
          ...(await solvePowHeaders("dropbox_init", "198.51.100.31")),
        },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: inboundPlain.byteLength,
        }),
      })
    ).json();
    createdTransferIds.push(dbInit.transfer_uuid);
    const dbMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const dbWrapped = await wrapMtkForRecipient(
      dbMtk,
      b64uDecode(pubDb.owner_public_key),
      dbInit.transfer_uuid,
    );
    const dbKeys = await deriveTransferKeys(dbMtk, dbInit.transfer_uuid);
    const dbMeta = await encryptAesGcm(
      dbKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "file",
          filename: "w9.pdf",
          mimeType: "application/pdf",
          originalSizeBytes: inboundPlain.byteLength,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(dbInit.transfer_uuid),
    );
    const dbChunk = await encryptAesGcm(
      dbKeys.payloadKey,
      inboundPlain,
      buildChunkAad(dbInit.transfer_uuid, 0, true),
    );
    await fetch(dbInit.upload_urls[0], {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: dbChunk,
    });
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/dropboxes/${dropboxId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transfer_uuid: dbInit.transfer_uuid,
            ephemeral_public_key: b64uEncode(dbWrapped.ephemeralPublicKey),
            wrapped_mtk: b64uEncode(dbWrapped.wrappedMtk),
            encrypted_metadata: b64uEncode(dbMeta),
          }),
        })
      ).status,
      200,
    );

    // Public outbound /info, /reveal, and /d/[id] must reject inbound_dropbox UUIDs with uniform 410
    assert.equal(
      (await fetch(`${BASE_URL}/api/transfers/${dbInit.transfer_uuid}/info`))
        .status,
      410,
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/transfers/${dbInit.transfer_uuid}/reveal`, {
          method: "POST",
        })
      ).status,
      410,
    );

    const aliceDropboxes = await alice.req("/api/dropboxes");
    assert.equal(aliceDropboxes.status, 200);
    const alicePriv = await unwrapPrivateKeyWithKek(
      aliceBundle.password,
      aliceDropboxes.json.account_keys.kdfSalt,
      aliceDropboxes.json.account_keys.encryptedPrivateKey,
    );
    const decInboundRes = await alice.req(
      `/api/transfers/${dbInit.transfer_uuid}/decrypt-inbound`,
      { method: "POST" },
    );
    assert.equal(decInboundRes.status, 200);
    const unwrappedDbMtk = await unwrapMtkForRecipient(
      b64uDecode(decInboundRes.json.wrapped_mtk),
      b64uDecode(decInboundRes.json.ephemeral_public_key),
      alicePriv,
      dbInit.transfer_uuid,
    );
    const aliceDbKeys = await deriveTransferKeys(
      unwrappedDbMtk,
      dbInit.transfer_uuid,
    );
    const decInboundBytes = await decryptAesGcm(
      aliceDbKeys.payloadKey,
      new Uint8Array(
        await (await fetch(decInboundRes.json.download_urls[0])).arrayBuffer(),
      ),
      buildChunkAad(dbInit.transfer_uuid, 0, true),
    );
    assert.equal(
      textDecoder.decode(decInboundBytes),
      "inbound-client-tax-pdf-bytes",
    );
    assert.equal(
      (
        await alice.req(`/api/transfers/${dbInit.transfer_uuid}/burn`, {
          method: "POST",
        })
      ).status,
      200,
    );
    console.log("[5/29] B2B branding, CSP nonces & inbound X25519 dropbox passed");

    // 5. Verified Contacts & Direct Contact Drop + Revocation
    const cReq = await alice.req("/api/contacts/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: bobBundle.email }),
    });
    assert.equal(cReq.status, 201);
    const reqId = cReq.json.contact.id;
    assert.equal(
      (await bob.req(`/api/contacts/${reqId}/accept`, { method: "POST" })).status,
      200,
    );

    const aliceContacts = (await alice.req("/api/contacts")).json;
    const alicePeerRowId = aliceContacts.acceptedContacts[0].id;
    assert.equal(
      (
        await alice.req(`/api/contacts/${alicePeerRowId}/verify`, {
          method: "POST",
        })
      ).json.fingerprint_verified,
      true,
    );

    const dropText = "verified-contact-drop-burn";
    const dropBytes = textEncoder.encode(dropText);
    const cdInit = await alice.req("/api/transfers/contact-drop/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient_id: bobBundle.id,
        chunk_count: 1,
        total_size_bytes: dropBytes.byteLength,
        burn_after_view: true,
      }),
    });
    assert.equal(cdInit.status, 201);
    const cdId = cdInit.json.transfer_uuid;
    createdTransferIds.push(cdId);

    const cdMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const cdWrapped = await wrapMtkForRecipient(
      cdMtk,
      b64uDecode(aliceContacts.acceptedContacts[0].publicKey),
      cdId,
    );
    const cdKeys = await deriveTransferKeys(cdMtk, cdId);
    const cdMeta = await encryptAesGcm(
      cdKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "secret",
          mimeType: "text/plain; charset=utf-8",
          originalSizeBytes: dropBytes.byteLength,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(cdId),
    );
    const cdChunk = await encryptAesGcm(
      cdKeys.payloadKey,
      dropBytes,
      buildChunkAad(cdId, 0, true),
    );
    await fetch(cdInit.json.upload_urls[0], {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: cdChunk,
    });
    assert.equal(
      (
        await alice.req(`/api/transfers/contact-drop/${cdId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ephemeral_public_key: b64uEncode(cdWrapped.ephemeralPublicKey),
            wrapped_mtk: b64uEncode(cdWrapped.wrappedMtk),
            encrypted_metadata: b64uEncode(cdMeta),
          }),
        })
      ).status,
      200,
    );

    const bobContacts = (await bob.req("/api/contacts")).json;
    const bobPriv = await unwrapPrivateKeyWithKek(
      bobBundle.password,
      bobContacts.accountKeys.kdfSalt,
      bobContacts.accountKeys.encryptedPrivateKey,
    );
    const decCd = await bob.req(`/api/transfers/${cdId}/decrypt-inbound`, {
      method: "POST",
    });
    assert.equal(decCd.status, 200);
    const bobCdMtk = await unwrapMtkForRecipient(
      b64uDecode(decCd.json.wrapped_mtk),
      b64uDecode(decCd.json.ephemeral_public_key),
      bobPriv,
      cdId,
    );
    const bobCdKeys = await deriveTransferKeys(bobCdMtk, cdId);
    const decCdPlain = await decryptAesGcm(
      bobCdKeys.payloadKey,
      new Uint8Array(
        await (await fetch(decCd.json.download_urls[0])).arrayBuffer(),
      ),
      buildChunkAad(cdId, 0, true),
    );
    assert.equal(textDecoder.decode(decCdPlain), dropText);
    assert.ok(decCd.json.burn_token);
    assert.equal(
      (
        await bob.req(`/api/transfers/${cdId}/confirm-burn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ burn_token: decCd.json.burn_token }),
        })
      ).status,
      200,
    );
    await assertS3Gone(s3, cdId);

    // Revoke -> 403
    assert.equal(
      (
        await alice.req(`/api/contacts/${alicePeerRowId}/revoke`, {
          method: "POST",
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await alice.req("/api/transfers/contact-drop/init", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recipient_id: bobBundle.id,
            chunk_count: 1,
            total_size_bytes: 16,
          }),
        })
      ).status,
      403,
    );
    console.log("[6/29] Verified X25519 contacts, direct drop, & revocation 403 passed");

    // 6. Sliding-Window Rate Limiting (429 + Retry-After)
    for (let i = 0; i < 10; i++) {
      assert.equal(
        (
          await fetch(`${BASE_URL}/api/transfers/${deadUuid}/reveal`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "198.51.100.77",
            },
            body: "{}",
          })
        ).status,
        410,
      );
    }
    const rlReveal = await fetch(`${BASE_URL}/api/transfers/${deadUuid}/reveal`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "198.51.100.77",
      },
      body: "{}",
    });
    assert.equal(rlReveal.status, 429);
    assert.equal(rlReveal.headers.get("cache-control"), "no-store");
    assert.ok(Number(rlReveal.headers.get("retry-after")) >= 1);

    for (let i = 0; i < 10; i++) {
      assert.equal(
        (
          await fetch(`${BASE_URL}/api/auth/login/salt`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "198.51.100.88",
            },
            body: JSON.stringify({ email: aliceBundle.email }),
          })
        ).status,
        200,
      );
    }
    const rlAuth = await fetch(`${BASE_URL}/api/auth/login/salt`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "198.51.100.88",
      },
      body: JSON.stringify({ email: aliceBundle.email }),
    });
    assert.equal(rlAuth.status, 429);
    assert.equal(rlAuth.headers.get("cache-control"), "no-store");
    assert.ok(Number(rlAuth.headers.get("retry-after")) >= 1);
    console.log("[7/29] Sliding-window 429 rate limiting passed");

    // 7. Public routes (CSP nonces + headers) & Reaper cleanup
    for (const p of [
      "/",
      "/security",
      "/legal/terms",
      "/legal/privacy",
      "/signup",
    ]) {
      const r1 = await fetch(`${BASE_URL}${p}`);
      const r2 = await fetch(`${BASE_URL}${p}`);
      assert.equal(r1.status, 200, `${p} expected 200`);
      const n1 = extractCspNonce(r1.headers.get("content-security-policy"));
      const n2 = extractCspNonce(r2.headers.get("content-security-policy"));
      assert.ok(n1 && n2 && n1 !== n2, `${p} CSP nonces must rotate`);
      assert.equal(r1.headers.get("referrer-policy"), "no-referrer");
    }

    await pool.query(
      `UPDATE rate_limits SET expires_at = NOW() - INTERVAL '1 second'`,
    );
    const reaperRes = await fetch(`${BASE_URL}/api/internal/reaper`, {
      method: "POST",
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    });
    assert.equal(reaperRes.status, 200);
    const reaperJson = await reaperRes.json();
    assert.ok(reaperJson.rate_limits_purged >= 20);
    console.log("[8/29] Public CSP headers & reaper cleanup passed");

    // 9. Unified Email Delivery: Split-Key Email, OTP Verify, KeyB Shredding, Undo-Send & Contact Drop Notification
    await clearMailpitMessages();

    const splitSecret = "split-key-two-key-turn-secret-payload";
    const splitBytes = textEncoder.encode(splitSecret);
    const keyA = webcrypto.getRandomValues(new Uint8Array(32));
    const keyB = webcrypto.getRandomValues(new Uint8Array(32));

    const splitInit = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: splitBytes.byteLength,
        ttl_seconds: 86400,
        burn_after_view: true,
        delivery_mode: "split_key_email",
        server_key_share: b64uEncode(keyB),
        recipient_email: bobBundle.email,
      }),
    });
    assert.equal(splitInit.status, 201);
    const splitEmailId = splitInit.json.transfer_uuid;
    createdTransferIds.push(splitEmailId);

    const splitKeys = await deriveTransferKeys(
      keyA,
      splitEmailId,
      undefined,
      keyB,
    );
    const splitMeta = await encryptAesGcm(
      splitKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "secret",
          mimeType: "text/plain; charset=utf-8",
          originalSizeBytes: splitBytes.byteLength,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(splitEmailId),
    );
    const splitChunk = await encryptAesGcm(
      splitKeys.payloadKey,
      splitBytes,
      buildChunkAad(splitEmailId, 0, true),
    );
    assert.equal(
      (
        await fetch(splitInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: splitChunk,
        })
      ).status,
      200,
    );
    await assertS3Present(s3, splitEmailId);
    assert.equal(
      (
        await alice.req(`/api/transfers/${splitEmailId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ encrypted_metadata: b64uEncode(splitMeta) }),
        })
      ).status,
      200,
    );

    const listBeforeEmail = await alice.req("/api/transfers?status=all&limit=50");
    assert.equal(listBeforeEmail.status, 200);
    const dashRowBefore = listBeforeEmail.json.transfers.find(
      (t) => t.id === splitEmailId,
    );
    assert.ok(dashRowBefore);
    assert.equal(dashRowBefore.delivery_mode, "split_key_email");
    assert.equal(dashRowBefore.email_sent_at, null);

    const sendEmailRes = await alice.req(
      `/api/transfers/${splitEmailId}/send-email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient_email: bobBundle.email,
          key_a: b64uEncode(keyA),
        }),
      },
    );
    assert.equal(sendEmailRes.status, 200);

    const dupEmailRes = await alice.req(
      `/api/transfers/${splitEmailId}/send-email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient_email: bobBundle.email,
          key_a: b64uEncode(keyA),
        }),
      },
    );
    assert.equal(dupEmailRes.status, 409);

    const listAfterEmail = await alice.req("/api/transfers?status=all&limit=50");
    assert.equal(listAfterEmail.status, 200);
    const dashRowAfter = listAfterEmail.json.transfers.find(
      (t) => t.id === splitEmailId,
    );
    assert.ok(dashRowAfter && typeof dashRowAfter.email_sent_at === "string");

    const handoffEmail = await waitForMailpitMessage(
      bobBundle.email,
      "Encrypted handoff",
    );
    const keyAMatch = String(handoffEmail.Text ?? "").match(
      new RegExp(`/d/${splitEmailId}#([A-Za-z0-9_-]+)`),
    );
    assert.ok(keyAMatch && keyAMatch[1] === b64uEncode(keyA));
    const extractedKeyA = b64uDecode(keyAMatch[1]);

    // Wrong email on OTP request must return uniform 200 without sending email
    const wrongOtpReq = await fetch(
      `${BASE_URL}/api/transfers/${splitEmailId}/otp/request`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "198.51.100.91",
          ...(await solvePowHeaders("otp_request", "198.51.100.91")),
        },
        body: JSON.stringify({ email: "wrong-recipient@example.com" }),
      },
    );
    assert.equal(wrongOtpReq.status, 200);
    const allMailAfterWrong = await listMailpitMessages();
    assert.equal(
      allMailAfterWrong.some((m) =>
        (m.To ?? []).some(
          (r) => String(r.Address).toLowerCase() === "wrong-recipient@example.com",
        ),
      ),
      false,
    );

    // Reveal without OTP or with wrong OTP must fail 401 INVALID_OTP
    const splitRevealJar = new ClientJar("198.51.100.92");
    const missingOtpRev = await splitRevealJar.req(
      `/api/transfers/${splitEmailId}/reveal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
    );
    assert.equal(missingOtpRev.status, 401);
    assert.equal(missingOtpRev.json.error, "OTP_REQUIRED");

    // Request valid OTP, read from Mailpit, reveal KeyB + decrypt
    const validOtpReq = await splitRevealJar.req(
      `/api/transfers/${splitEmailId}/otp/request`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("otp_request", splitRevealJar.forwardedIp)),
        },
        body: JSON.stringify({ email: bobBundle.email }),
      },
    );
    assert.equal(validOtpReq.status, 200);

    const otpEmail = await waitForMailpitMessage(
      bobBundle.email,
      "verification code",
    );
    const otpMatch = String(otpEmail.Text ?? "").match(/\b(\d{6})\b/);
    assert.ok(otpMatch, "Expected 6-digit OTP code in Mailpit email");
    const otpCode = otpMatch[1];

    const wrongOtpCode = otpCode === "000000" ? "111111" : "000000";
    const wrongOtpRev = await splitRevealJar.req(
      `/api/transfers/${splitEmailId}/reveal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otp_code: wrongOtpCode }),
      },
    );
    assert.equal(wrongOtpRev.status, 401);
    assert.equal(wrongOtpRev.json.error, "INVALID_OTP");

    const splitRev = await splitRevealJar.req(
      `/api/transfers/${splitEmailId}/reveal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otp_code: otpCode }),
      },
    );
    assert.equal(splitRev.status, 200);
    assert.equal(splitRev.json.server_key_share, b64uEncode(keyB));

    const combinedKeys = await deriveTransferKeys(
      extractedKeyA,
      splitEmailId,
      undefined,
      b64uDecode(splitRev.json.server_key_share),
    );
    const splitDecryptedChunk = await decryptAesGcm(
      combinedKeys.payloadKey,
      new Uint8Array(
        await (await fetch(splitRev.json.download_urls[0])).arrayBuffer(),
      ),
      buildChunkAad(splitEmailId, 0, true),
    );
    assert.equal(textDecoder.decode(splitDecryptedChunk), splitSecret);

    assert.ok(splitRev.json.burn_token);
    assert.equal(
      (
        await splitRevealJar.req(
          `/api/transfers/${splitEmailId}/confirm-burn`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ burn_token: splitRev.json.burn_token }),
          },
        )
      ).status,
      200,
    );
    await assertS3Gone(s3, splitEmailId);
    const shreddedCheck = await pool.query(
      `SELECT status, server_key_share FROM transfers WHERE id = $1`,
      [splitEmailId],
    );
    assert.equal(shreddedCheck.rows[0].status, "burned");
    assert.equal(shreddedCheck.rows[0].server_key_share, null);
    assert.equal(
      (
        await splitRevealJar.req(`/api/transfers/${splitEmailId}/reveal`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ otp_code: otpCode }),
        })
      ).status,
      410,
    );

    // Re-pair Alice & Bob (after Scenario 6 revocation) + Undo-Send Pending Burn + Zero-Key Email Notify
    const rePairReq = await alice.req("/api/contacts/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: bobBundle.email }),
    });
    assert.equal(rePairReq.status, 201);
    assert.equal(
      (
        await bob.req(`/api/contacts/${rePairReq.json.contact.id}/accept`, {
          method: "POST",
        })
      ).status,
      200,
    );

    const undoDropInit = await alice.req("/api/transfers/contact-drop/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient_id: bobBundle.id,
        chunk_count: 1,
        total_size_bytes: 16,
      }),
    });
    assert.equal(undoDropInit.status, 201);
    const undoDropId = undoDropInit.json.transfer_uuid;
    createdTransferIds.push(undoDropId);
    assert.equal(
      (
        await alice.req(`/api/transfers/${undoDropId}/burn`, {
          method: "POST",
        })
      ).status,
      200,
    );

    const notifyDropText = "notified-contact-drop-zero-key";
    const notifyDropBytes = textEncoder.encode(notifyDropText);
    const notifyInit = await alice.req("/api/transfers/contact-drop/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient_id: bobBundle.id,
        chunk_count: 1,
        total_size_bytes: notifyDropBytes.byteLength,
        burn_after_view: true,
      }),
    });
    assert.equal(notifyInit.status, 201);
    const notifyDropId = notifyInit.json.transfer_uuid;
    createdTransferIds.push(notifyDropId);

    const notifyMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const notifyWrapped = await wrapMtkForRecipient(
      notifyMtk,
      bobBundle.publicKey,
      notifyDropId,
    );
    const notifyKeys = await deriveTransferKeys(notifyMtk, notifyDropId);
    const notifyMeta = await encryptAesGcm(
      notifyKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "secret",
          mimeType: "text/plain; charset=utf-8",
          originalSizeBytes: notifyDropBytes.byteLength,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(notifyDropId),
    );
    const notifyChunk = await encryptAesGcm(
      notifyKeys.payloadKey,
      notifyDropBytes,
      buildChunkAad(notifyDropId, 0, true),
    );
    assert.equal(
      (
        await fetch(notifyInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: notifyChunk,
        })
      ).status,
      200,
    );
    await assertS3Present(s3, notifyDropId);
    assert.equal(
      (
        await alice.req(`/api/transfers/contact-drop/${notifyDropId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ephemeral_public_key: b64uEncode(notifyWrapped.ephemeralPublicKey),
            wrapped_mtk: b64uEncode(notifyWrapped.wrappedMtk),
            encrypted_metadata: b64uEncode(notifyMeta),
            notify_recipient_email: true,
          }),
        })
      ).status,
      200,
    );

    const notifyEmail = await waitForMailpitMessage(
      bobBundle.email,
      "New encrypted drop",
    );
    const notifyText = String(notifyEmail.Text ?? "");
    assert.ok(notifyText.includes("/app/contacts"));
    assert.ok(notifyText.includes("No decryption keys"));
    assert.equal(notifyText.includes("#"), false);

    const decNotify = await bob.req(
      `/api/transfers/${notifyDropId}/decrypt-inbound`,
      { method: "POST" },
    );
    assert.equal(decNotify.status, 200);
    const bobNotifyMtk = await unwrapMtkForRecipient(
      b64uDecode(decNotify.json.wrapped_mtk),
      b64uDecode(decNotify.json.ephemeral_public_key),
      bobPriv,
      notifyDropId,
    );
    const bobNotifyKeys = await deriveTransferKeys(bobNotifyMtk, notifyDropId);
    const decNotifyPlain = await decryptAesGcm(
      bobNotifyKeys.payloadKey,
      new Uint8Array(
        await (await fetch(decNotify.json.download_urls[0])).arrayBuffer(),
      ),
      buildChunkAad(notifyDropId, 0, true),
    );
    assert.equal(textDecoder.decode(decNotifyPlain), notifyDropText);
    assert.ok(decNotify.json.burn_token);
    assert.equal(
      (
        await bob.req(`/api/transfers/${notifyDropId}/confirm-burn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ burn_token: decNotify.json.burn_token }),
        })
      ).status,
      200,
    );
    await assertS3Gone(s3, notifyDropId);
    console.log(
      "[9/29] Unified email delivery, Split-Key OTP, Undo-Send & contact notification passed",
    );

    // 10. KEK-Encrypted Private Labels & SHA-256 Hash-Chained Audit Log Integrity
    const aliceNewPassRes = await alice.req("/api/contacts");
    assert.equal(aliceNewPassRes.status, 200);
    const { kek: aliceCurrentKek } = await deriveSplitPasswordKeys(
      aliceBundle.password,
      b64uDecode(aliceNewPassRes.json.accountKeys.kdfSalt),
    );
    const labelPlainObj = {
      version: 1,
      label: "Acme Q4 Wire Credentials",
      note: "Contact-drop verified with Bob",
      tags: ["finance", "acme"],
    };
    const labelAad = textEncoder.encode(
      `gateward-v1-transfer-label|${notifyDropId}|${aliceBundle.id}`,
    );
    const encryptedLabelBlob = await encryptAesGcm(
      aliceCurrentKek,
      textEncoder.encode(JSON.stringify(labelPlainObj)),
      labelAad,
    );
    const encodedLabel = b64uEncode(encryptedLabelBlob);

    const setLabelRes = await alice.req(`/api/transfers/${notifyDropId}/label`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ encrypted_sender_label: encodedLabel }),
    });
    assert.equal(setLabelRes.status, 200);
    assert.equal(setLabelRes.json.has_label, true);

    const aliceTransfers = await alice.req("/api/transfers?status=all&limit=50");
    assert.equal(aliceTransfers.status, 200);
    const aliceLabeledRow = aliceTransfers.json.transfers.find(
      (t) => t.id === notifyDropId,
    );
    assert.ok(aliceLabeledRow);
    assert.equal(aliceLabeledRow.can_edit_label, true);
    assert.equal(aliceLabeledRow.encrypted_sender_label, encodedLabel);

    const decLabelBytes = await decryptAesGcm(
      aliceCurrentKek,
      b64uDecode(aliceLabeledRow.encrypted_sender_label),
      labelAad,
    );
    assert.deepEqual(JSON.parse(textDecoder.decode(decLabelBytes)), labelPlainObj);

    // Recipient Bob must never receive or modify Alice's private sender label
    const bobTransfers = await bob.req("/api/transfers?status=all&limit=50");
    assert.equal(bobTransfers.status, 200);
    const bobReceivedRow = bobTransfers.json.transfers.find(
      (t) => t.id === notifyDropId,
    );
    assert.ok(bobReceivedRow);
    assert.equal(bobReceivedRow.can_edit_label, false);
    assert.equal(bobReceivedRow.encrypted_sender_label, null);
    assert.equal(
      (
        await bob.req(`/api/transfers/${notifyDropId}/label`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ encrypted_sender_label: null }),
        })
      ).status,
      404,
    );

    const clearLabelRes = await alice.req(
      `/api/transfers/${notifyDropId}/label`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ encrypted_sender_label: null }),
      },
    );
    assert.equal(clearLabelRes.status, 200);
    assert.equal(clearLabelRes.json.has_label, false);

    // Verify full SHA-256 hash chain for Alice & Bob + transfer_id filtering
    const aliceAuditFull = await alice.req("/api/audit?verify=1");
    assert.equal(aliceAuditFull.status, 200);
    assert.ok(aliceAuditFull.json.events.length >= 6);
    const verifiedAliceCount = await verifyAuditChainEntries(
      aliceAuditFull.json.events,
      aliceBundle.id,
    );
    assert.equal(verifiedAliceCount, aliceAuditFull.json.events.length);

    const bobAuditFull = await bob.req("/api/audit?verify=1");
    assert.equal(bobAuditFull.status, 200);
    assert.equal(bobAuditFull.json.events.length, 0);

    // Bob sees incoming contact_drop audit events labeled as Peer Chain with valid SHA-256 digests
    const bobAuditVisible = await bob.req("/api/audit");
    assert.equal(bobAuditVisible.status, 200);
    assert.ok(bobAuditVisible.json.events.length >= 2);
    assert.ok(
      bobAuditVisible.json.events.every(
        (ev) => ev.is_own_chain === false && ev.chain_user_id === aliceBundle.id,
      ),
    );
    await verifyAuditChainEntries(bobAuditVisible.json.events, bobBundle.id);

    const filteredSplitAudit = await alice.req(
      `/api/audit?transfer_id=${splitEmailId}`,
    );
    assert.equal(filteredSplitAudit.status, 200);
    assert.ok(filteredSplitAudit.json.events.length >= 3);
    for (const ev of filteredSplitAudit.json.events) {
      assert.equal(ev.transfer_id, splitEmailId);
    }

    console.log(
      "[10/29] KEK private labels & SHA-256 hash-chained audit verification passed",
    );

    // 11. Multi-File v2 Encrypted Bundle Across 5 MiB Boundary + Selective Extraction + CSP Assertions
    const CHUNK_5MIB = 5 * 1024 * 1024;
    const bundleFileA = textEncoder.encode("DB_HOST=postgres\nMODE=zero_knowledge\n");
    const bundleFileB = new Uint8Array(CHUNK_5MIB);
    bundleFileB.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    for (let i = 8; i < bundleFileB.byteLength; i += 4096) {
      bundleFileB[i] = i & 0xff;
    }
    const bundleFileC = textEncoder.encode("%PDF-1.4\n%gateward-bundle-test\n");

    const bundleTotalSize =
      bundleFileA.byteLength + bundleFileB.byteLength + bundleFileC.byteLength;
    const bundleConcat = new Uint8Array(bundleTotalSize);
    bundleConcat.set(bundleFileA, 0);
    bundleConcat.set(bundleFileB, bundleFileA.byteLength);
    bundleConcat.set(
      bundleFileC,
      bundleFileA.byteLength + bundleFileB.byteLength,
    );

    const bundleManifest = {
      version: 2,
      kind: "bundle",
      files: [
        {
          name: ".env.production",
          mimeType: "text/plain",
          size: bundleFileA.byteLength,
          byteOffset: 0,
          byteLength: bundleFileA.byteLength,
        },
        {
          name: "diagram.png",
          mimeType: "image/png",
          size: bundleFileB.byteLength,
          byteOffset: bundleFileA.byteLength,
          byteLength: bundleFileB.byteLength,
        },
        {
          name: "statement.pdf",
          mimeType: "application/pdf",
          size: bundleFileC.byteLength,
          byteOffset: bundleFileA.byteLength + bundleFileB.byteLength,
          byteLength: bundleFileC.byteLength,
        },
      ],
      originalSizeBytes: bundleTotalSize,
      chunkCount: 2,
      chunkSizeBytes: CHUNK_5MIB,
    };

    const bundleInit = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 2,
        total_size_bytes: bundleTotalSize,
        ttl_seconds: 86400,
        burn_after_view: true,
      }),
    });
    assert.equal(bundleInit.status, 201);
    assert.equal(bundleInit.json.upload_urls.length, 2);
    const bundleId = bundleInit.json.transfer_uuid;
    createdTransferIds.push(bundleId);

    const bundleMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const bundleKeys = await deriveTransferKeys(bundleMtk, bundleId);
    const bundleEncMeta = await encryptAesGcm(
      bundleKeys.metadataKey,
      textEncoder.encode(JSON.stringify(bundleManifest)),
      textEncoder.encode(bundleId),
    );
    const bundleChunk0 = await encryptAesGcm(
      bundleKeys.payloadKey,
      bundleConcat.subarray(0, CHUNK_5MIB),
      buildChunkAad(bundleId, 0, false),
    );
    const bundleChunk1 = await encryptAesGcm(
      bundleKeys.payloadKey,
      bundleConcat.subarray(CHUNK_5MIB),
      buildChunkAad(bundleId, 1, true),
    );

    assert.equal(
      (
        await fetch(bundleInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: bundleChunk0,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(bundleInit.json.upload_urls[1], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: bundleChunk1,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await alice.req(`/api/transfers/${bundleId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ encrypted_metadata: b64uEncode(bundleEncMeta) }),
        })
      ).status,
      200,
    );

    // Check strict CSP headers on /d/[id] (includes frame-src blob: & object-src 'none')
    const bundlePageRes = await fetch(`${BASE_URL}/d/${bundleId}`);
    assert.equal(bundlePageRes.status, 200);
    const bundleCsp = bundlePageRes.headers.get("content-security-policy") ?? "";
    assert.ok(bundleCsp.includes("default-src 'none'"));
    assert.ok(bundleCsp.includes("frame-src blob:"));
    assert.ok(bundleCsp.includes("object-src 'none'"));

    const bundleRevJar = new ClientJar("198.51.100.95");
    const bundleRev = await bundleRevJar.req(
      `/api/transfers/${bundleId}/reveal`,
      { method: "POST" },
    );
    assert.equal(bundleRev.status, 200);
    assert.equal(bundleRev.json.download_urls.length, 2);

    const decMetaBytes = await decryptAesGcm(
      bundleKeys.metadataKey,
      b64uDecode(bundleRev.json.encrypted_metadata),
      textEncoder.encode(bundleId),
    );
    const decManifest = JSON.parse(textDecoder.decode(decMetaBytes));
    assert.equal(decManifest.version, 2);
    assert.equal(decManifest.files.length, 3);

    const decChunk0 = await decryptAesGcm(
      bundleKeys.payloadKey,
      new Uint8Array(
        await (await fetch(bundleRev.json.download_urls[0])).arrayBuffer(),
      ),
      buildChunkAad(bundleId, 0, false),
    );
    const decChunk1 = await decryptAesGcm(
      bundleKeys.payloadKey,
      new Uint8Array(
        await (await fetch(bundleRev.json.download_urls[1])).arrayBuffer(),
      ),
      buildChunkAad(bundleId, 1, true),
    );

    assert.ok(bundleRev.json.burn_token);
    assert.equal(
      (
        await bundleRevJar.req(`/api/transfers/${bundleId}/confirm-burn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ burn_token: bundleRev.json.burn_token }),
        })
      ).status,
      200,
    );
    await assertS3Gone(s3, bundleId, 2);

    const extractRange = (chunks, byteOffset, byteLength) => {
      const out = new Uint8Array(byteLength);
      let outPos = 0;
      let cursor = 0;
      const targetEnd = byteOffset + byteLength;
      for (const ch of chunks) {
        const cStart = cursor;
        const cEnd = cursor + ch.byteLength;
        cursor = cEnd;
        if (cEnd <= byteOffset || cStart >= targetEnd) continue;
        const lStart = Math.max(0, byteOffset - cStart);
        const lEnd = Math.min(ch.byteLength, targetEnd - cStart);
        out.set(ch.subarray(lStart, lEnd), outPos);
        outPos += lEnd - lStart;
      }
      return out;
    };

    const chunks = [decChunk0, decChunk1];
    assert.deepEqual(
      extractRange(chunks, decManifest.files[0].byteOffset, decManifest.files[0].byteLength),
      bundleFileA,
    );
    assert.deepEqual(
      extractRange(chunks, decManifest.files[1].byteOffset, decManifest.files[1].byteLength),
      bundleFileB,
    );
    assert.deepEqual(
      extractRange(chunks, decManifest.files[2].byteOffset, decManifest.files[2].byteLength),
      bundleFileC,
    );
    console.log(
      "[11/29] Multi-file v2 encrypted bundle across 5 MiB boundary, selective extract & CSP passed",
    );

    // 12. SaaS Tiers, Entitlements Enforcement, Local Billing Simulator & /pricing
    const pr1 = await fetch(`${BASE_URL}/pricing`);
    const pr2 = await fetch(`${BASE_URL}/pricing`);
    assert.equal(pr1.status, 200);
    const prNonce1 = extractCspNonce(pr1.headers.get("content-security-policy"));
    const prNonce2 = extractCspNonce(pr2.headers.get("content-security-policy"));
    assert.ok(prNonce1 && prNonce2 && prNonce1 !== prNonce2);
    assert.equal(pr1.headers.get("referrer-policy"), "no-referrer");

    const bobBillingInit = await bob.req("/api/billing/status");
    assert.equal(bobBillingInit.status, 200);
    assert.equal(bobBillingInit.json.plan_tier, "free");
    assert.equal(bobBillingInit.json.dev_simulator_enabled, true);

    const bobBrandDenied = await bob.req("/api/settings/branding", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org_name: "Bob Corp", brand_accent_hex: "#0F766E" }),
    });
    assert.equal(bobBrandDenied.status, 403);
    assert.equal(bobBrandDenied.json.error, "PLAN_UPGRADE_REQUIRED");
    assert.equal(bobBrandDenied.json.code, "CUSTOM_BRANDING_REQUIRED");

    const bobBrandReset = await bob.req("/api/settings/branding", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        org_name: null,
        brand_logo_url: null,
        brand_accent_hex: null,
      }),
    });
    assert.equal(bobBrandReset.status, 200);

    const bobOverSize = await bob.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 21,
        total_size_bytes: 105 * 1024 * 1024,
        ttl_seconds: 86400,
        burn_after_view: false,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(bobOverSize.status, 403);
    assert.equal(bobOverSize.json.code, "MAX_TRANSFER_SIZE");

    const bobOverTtl = await bob.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 16,
        ttl_seconds: 2592000,
        burn_after_view: false,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(bobOverTtl.status, 403);
    assert.equal(bobOverTtl.json.code, "MAX_TTL_EXCEEDED");

    const bobBurnFree = await bob.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 16,
        ttl_seconds: 604800,
        burn_after_view: true,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(bobBurnFree.status, 201);
    createdTransferIds.push(bobBurnFree.json.transfer_uuid);

    const bobBox1 = await bob.req("/api/dropboxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Bob Free Box",
        max_size_bytes: 100 * 1024 * 1024,
        ttl_seconds: 86400,
      }),
    });
    assert.equal(bobBox1.status, 201);
    createdDropboxIds.push(bobBox1.json.dropbox.id);

    const bobBox2 = await bob.req("/api/dropboxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Bob Second Box",
        max_size_bytes: 100 * 1024 * 1024,
        ttl_seconds: 86400,
      }),
    });
    assert.equal(bobBox2.status, 201);
    createdDropboxIds.push(bobBox2.json.dropbox.id);

    const bobBox3Denied = await bob.req("/api/dropboxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Bob Third Box",
        max_size_bytes: 100 * 1024 * 1024,
        ttl_seconds: 86400,
      }),
    });
    assert.equal(bobBox3Denied.status, 403);
    assert.equal(bobBox3Denied.json.code, "MAX_ACTIVE_DROPBOXES");

    const bobAuditExportDenied = await bob.req("/api/audit?export=json");
    assert.equal(bobAuditExportDenied.status, 403);
    assert.equal(bobAuditExportDenied.json.code, "AUDIT_EXPORT_REQUIRED");

    const bobToPro = await bob.req("/api/billing/dev-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tier: "pro" }),
    });
    assert.equal(bobToPro.status, 200);
    assert.equal(bobToPro.json.plan_tier, "pro");

    const bobProTransfer = await bob.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 21,
        total_size_bytes: 105 * 1024 * 1024,
        ttl_seconds: 604800,
        burn_after_view: false,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(bobProTransfer.status, 201);
    createdTransferIds.push(bobProTransfer.json.transfer_uuid);

    const bobBox2Pro = await bob.req("/api/dropboxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Bob Pro Box 2",
        max_size_bytes: 512 * 1024 * 1024,
        ttl_seconds: 604800,
      }),
    });
    assert.equal(bobBox2Pro.status, 201);
    createdDropboxIds.push(bobBox2Pro.json.dropbox.id);

    const bobAuditJson = await bob.req("/api/audit?export=json");
    assert.equal(bobAuditJson.status, 200);
    assert.ok(Array.isArray(bobAuditJson.json?.events));

    const bobAuditCsv = await bob.req("/api/audit?export=csv");
    assert.equal(bobAuditCsv.status, 200);
    assert.ok(
      (bobAuditCsv.headers.get("content-type") ?? "").includes("text/csv"),
    );
    assert.ok(
      (bobAuditCsv.headers.get("content-disposition") ?? "").includes("attachment"),
    );

    const bobToTeam = await bob.req("/api/billing/dev-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tier: "team" }),
    });
    assert.equal(bobToTeam.status, 200);
    assert.equal(bobToTeam.json.plan_tier, "team");
    assert.equal(bobToTeam.json.limits.teamSeatAllowance, 3);
    assert.equal(bobToTeam.json.limits.maxTransferSizeBytes, 5 * 1024 * 1024 * 1024);

    console.log(
      "[12/29] SaaS tiers, entitlements enforcement, local billing simulator & /pricing passed",
    );

    // 13. Organizations, RBAC, Multi-Recipient X25519 Team Dropboxes & Revocation
    const proOrgBlocked = await alice.req("/api/orgs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Pro Blocked Org" }),
    });
    assert.equal(proOrgBlocked.status, 403);
    assert.equal(proOrgBlocked.json.error, "PLAN_UPGRADE_REQUIRED");
    assert.equal(proOrgBlocked.json.code, "TEAM_PLAN_REQUIRED");

    const aliceToTeam = await alice.req("/api/billing/dev-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tier: "team" }),
    });
    assert.equal(aliceToTeam.status, 200);
    assert.equal(aliceToTeam.json.plan_tier, "team");

    const orgRes = await alice.req("/api/orgs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Pineforge E2E Team" }),
    });
    assert.equal(orgRes.status, 201);
    const orgId = orgRes.json.organization.id;
    createdOrgIds.push(orgId);
    const aliceMemberId = orgRes.json.organization.members[0].id;

    const orgBrandRes = await alice.req(`/api/orgs/${orgId}/branding`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Pineforge Security Team",
        brand_accent_hex: "#1D4ED8",
      }),
    });
    assert.equal(orgBrandRes.status, 200);
    assert.equal(orgBrandRes.json.branding.brand_accent_hex, "#1D4ED8");

    await clearMailpitMessages();
    const inviteRes = await alice.req(`/api/orgs/${orgId}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: bobBundle.email, role: "member" }),
    });
    assert.equal(inviteRes.status, 201);
    const bobMemberId = inviteRes.json.member.id;
    assert.equal(inviteRes.json.member.status, "pending");

    const inviteMsg = await waitForMailpitMessage(
      bobBundle.email,
      "Invitation to join",
    );
    assert.ok((inviteMsg.Text ?? "").includes("/app/team"));
    assert.ok(!(inviteMsg.Text ?? "").includes("BEGIN PRIVATE KEY"));

    const bobOrgsBeforeAccept = await bob.req("/api/orgs");
    assert.equal(bobOrgsBeforeAccept.status, 200);
    assert.ok(
      bobOrgsBeforeAccept.json.pending_invites.some(
        (inv) => inv.memberId === bobMemberId && inv.organizationId === orgId,
      ),
    );

    const acceptRes = await bob.req(
      `/api/orgs/${orgId}/members/${bobMemberId}/accept`,
      { method: "POST" },
    );
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.json.member.status, "active");

    const teamBoxRes = await alice.req("/api/dropboxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Team Intake Vault",
        organization_id: orgId,
        max_size_bytes: 512 * 1024 * 1024,
        ttl_seconds: 604800,
      }),
    });
    assert.equal(teamBoxRes.status, 201);
    const teamDropboxId = teamBoxRes.json.dropbox.id;
    createdDropboxIds.push(teamDropboxId);
    assert.equal(teamBoxRes.json.dropbox.organizationId, orgId);
    assert.equal(teamBoxRes.json.dropbox.activeRecipientCount, 2);

    const teamPortal1 = await fetch(`${BASE_URL}/u/${teamDropboxId}`);
    const teamPortal2 = await fetch(`${BASE_URL}/u/${teamDropboxId}`);
    assert.equal(teamPortal1.status, 200);
    const tpHtml = await teamPortal1.text();
    const tpNonce1 = extractCspNonce(
      teamPortal1.headers.get("content-security-policy"),
    );
    const tpNonce2 = extractCspNonce(
      teamPortal2.headers.get("content-security-policy"),
    );
    assert.ok(tpNonce1 && tpNonce2 && tpNonce1 !== tpNonce2);
    assert.ok(tpHtml.includes("#1D4ED8"));
    assert.ok(tpHtml.includes("Pineforge Security Team"));

    const teamPubRes = await fetch(
      `${BASE_URL}/api/dropboxes/${teamDropboxId}/public`,
    );
    assert.equal(teamPubRes.status, 200);
    const teamPubText = await teamPubRes.text();
    const teamPubJson = JSON.parse(teamPubText);
    assert.equal(teamPubJson.is_team, true);
    assert.equal(teamPubJson.recipients.length, 2);
    assert.equal(teamPubText.includes(aliceBundle.email), false);
    assert.equal(teamPubText.includes(bobBundle.email), false);

    // External uploader encrypts multi-file v2 bundle to BOTH Alice & Bob
    const teamFile1 = textEncoder.encode("team-confidential-contract-pdf-data");
    const teamFile2 = textEncoder.encode("team-wire-instructions-2026");
    const teamPayload = new Uint8Array(
      teamFile1.byteLength + teamFile2.byteLength,
    );
    teamPayload.set(teamFile1, 0);
    teamPayload.set(teamFile2, teamFile1.byteLength);

    const tInit1 = await fetch(`${BASE_URL}/api/dropboxes/${teamDropboxId}/init`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "198.51.100.130",
        ...(await solvePowHeaders("dropbox_init", "198.51.100.130")),
      },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: teamPayload.byteLength,
      }),
    });
    assert.equal(tInit1.status, 201);
    const tInit1Json = await tInit1.json();
    const teamTx1 = tInit1Json.transfer_uuid;
    createdTransferIds.push(teamTx1);
    assert.equal(tInit1Json.recipients.length, 2);

    const tMtk1 = webcrypto.getRandomValues(new Uint8Array(32));
    const tKeys1 = await deriveTransferKeys(tMtk1, teamTx1);
    const tMetaObj1 = {
      version: 2,
      kind: "bundle",
      originalSizeBytes: teamPayload.byteLength,
      chunkCount: 1,
      chunkSizeBytes: 5 * 1024 * 1024,
      files: [
        {
          name: "contract.txt",
          mimeType: "text/plain",
          size: teamFile1.byteLength,
          byteOffset: 0,
          byteLength: teamFile1.byteLength,
        },
        {
          name: "wire.txt",
          mimeType: "text/plain",
          size: teamFile2.byteLength,
          byteOffset: teamFile1.byteLength,
          byteLength: teamFile2.byteLength,
        },
      ],
    };
    const tMetaEnc1 = await encryptAesGcm(
      tKeys1.metadataKey,
      textEncoder.encode(JSON.stringify(tMetaObj1)),
      textEncoder.encode(teamTx1),
    );
    const tChunkEnc1 = await encryptAesGcm(
      tKeys1.payloadKey,
      teamPayload,
      buildChunkAad(teamTx1, 0, true),
    );
    const tPut1 = await fetch(tInit1Json.upload_urls[0], {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: tChunkEnc1,
    });
    assert.equal(tPut1.status, 200);

    const wrappedEnvelopes1 = await Promise.all(
      tInit1Json.recipients.map(async (r) => {
        const wrapped = await wrapMtkForMember(
          tMtk1,
          b64uDecode(r.public_key),
          teamTx1,
          r.user_id,
        );
        return {
          user_id: r.user_id,
          ephemeral_public_key: b64uEncode(wrapped.ephemeralPublicKey),
          wrapped_mtk: b64uEncode(wrapped.wrappedMtk),
        };
      }),
    );

    // Reject duplicate user_id envelope in /complete
    const dupComplete = await fetch(
      `${BASE_URL}/api/dropboxes/${teamDropboxId}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transfer_uuid: teamTx1,
          recipient_envelopes: [wrappedEnvelopes1[0], wrappedEnvelopes1[0]],
          encrypted_metadata: b64uEncode(tMetaEnc1),
        }),
      },
    );
    assert.equal(dupComplete.status, 400);

    const tComplete1 = await fetch(
      `${BASE_URL}/api/dropboxes/${teamDropboxId}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transfer_uuid: teamTx1,
          recipient_envelopes: wrappedEnvelopes1,
          encrypted_metadata: b64uEncode(tMetaEnc1),
        }),
      },
    );
    assert.equal(tComplete1.status, 200);

    // Both Alice & Bob unlock their own private keys and decrypt teamTx1 identically
    const [aliceBoxWorkspace, bobBoxWorkspace] = await Promise.all([
      alice.req("/api/dropboxes"),
      bob.req("/api/dropboxes"),
    ]);
    assert.equal(aliceBoxWorkspace.status, 200);
    assert.equal(bobBoxWorkspace.status, 200);
    assert.ok(
      bobBoxWorkspace.json.inbound_transfers.some(
        (tx) => tx.id === teamTx1 && tx.hasKeyEnvelope === true,
      ),
    );

    const aliceIdentityPriv = await unwrapPrivateKeyWithKek(
      aliceBundle.password,
      aliceBoxWorkspace.json.account_keys.kdfSalt,
      aliceBoxWorkspace.json.account_keys.encryptedPrivateKey,
    );
    const bobIdentityPriv = await unwrapPrivateKeyWithKek(
      bobBundle.password,
      bobBoxWorkspace.json.account_keys.kdfSalt,
      bobBoxWorkspace.json.account_keys.encryptedPrivateKey,
    );

    for (const [jar, privKey, expectedUid] of [
      [alice, aliceIdentityPriv, aliceBundle.id],
      [bob, bobIdentityPriv, bobBundle.id],
    ]) {
      const decRes = await jar.req(
        `/api/transfers/${teamTx1}/decrypt-inbound`,
        { method: "POST" },
      );
      assert.equal(decRes.status, 200);
      assert.equal(decRes.json.wrap_mode, "member");
      assert.equal(decRes.json.envelope_user_id, expectedUid);

      const unwrappedMtk = await unwrapMtkForMember(
        b64uDecode(decRes.json.wrapped_mtk),
        b64uDecode(decRes.json.ephemeral_public_key),
        privKey,
        teamTx1,
        expectedUid,
      );
      const decKeys = await deriveTransferKeys(unwrappedMtk, teamTx1);
      const decMeta = JSON.parse(
        textDecoder.decode(
          await decryptAesGcm(
            decKeys.metadataKey,
            b64uDecode(decRes.json.encrypted_metadata),
            textEncoder.encode(teamTx1),
          ),
        ),
      );
      assert.equal(decMeta.version, 2);
      assert.equal(decMeta.files.length, 2);
      const decBytes = await decryptAesGcm(
        decKeys.payloadKey,
        new Uint8Array(
          await (await fetch(decRes.json.download_urls[0])).arrayBuffer(),
        ),
        buildChunkAad(teamTx1, 0, true),
      );
      assert.deepEqual(decBytes, teamPayload);
    }

    // Sole active owner cannot be revoked
    const soleOwnerRevoke = await alice.req(
      `/api/orgs/${orgId}/members/${aliceMemberId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revoked" }),
      },
    );
    assert.equal(soleOwnerRevoke.status, 409);

    // Revoke Bob -> immediately blocked from existing & new submissions
    const revokeBobRes = await alice.req(
      `/api/orgs/${orgId}/members/${bobMemberId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revoked" }),
      },
    );
    assert.equal(revokeBobRes.status, 200);
    assert.equal(revokeBobRes.json.member.status, "revoked");

    const revokedBobDecryptOld = await bob.req(
      `/api/transfers/${teamTx1}/decrypt-inbound`,
      { method: "POST" },
    );
    assert.equal(revokedBobDecryptOld.status, 403);

    // Public recipients list shrinks to 1 (Alice only)
    const teamPubAfterRevoke = await (
      await fetch(`${BASE_URL}/api/dropboxes/${teamDropboxId}/public`)
    ).json();
    assert.equal(teamPubAfterRevoke.recipients.length, 1);
    assert.equal(teamPubAfterRevoke.recipients[0].user_id, aliceBundle.id);

    // Second submission goes only to Alice; Bob gets 403, Alice decrypts
    const tSecret2 = textEncoder.encode("post-revocation-alice-only-secret");
    const tInit2 = await fetch(`${BASE_URL}/api/dropboxes/${teamDropboxId}/init`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "198.51.100.130",
        ...(await solvePowHeaders("dropbox_init", "198.51.100.130")),
      },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: tSecret2.byteLength,
      }),
    });
    assert.equal(tInit2.status, 201);
    const tInit2Json = await tInit2.json();
    const teamTx2 = tInit2Json.transfer_uuid;
    createdTransferIds.push(teamTx2);
    assert.equal(tInit2Json.recipients.length, 1);

    const tMtk2 = webcrypto.getRandomValues(new Uint8Array(32));
    const tKeys2 = await deriveTransferKeys(tMtk2, teamTx2);
    const tMetaEnc2 = await encryptAesGcm(
      tKeys2.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "file",
          filename: "after-revoke.txt",
          mimeType: "text/plain",
          originalSizeBytes: tSecret2.byteLength,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(teamTx2),
    );
    const tChunkEnc2 = await encryptAesGcm(
      tKeys2.payloadKey,
      tSecret2,
      buildChunkAad(teamTx2, 0, true),
    );
    assert.equal(
      (
        await fetch(tInit2Json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: tChunkEnc2,
        })
      ).status,
      200,
    );
    const aliceWrap2 = await wrapMtkForMember(
      tMtk2,
      b64uDecode(tInit2Json.recipients[0].public_key),
      teamTx2,
      tInit2Json.recipients[0].user_id,
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/dropboxes/${teamDropboxId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transfer_uuid: teamTx2,
            recipient_envelopes: [
              {
                user_id: tInit2Json.recipients[0].user_id,
                ephemeral_public_key: b64uEncode(aliceWrap2.ephemeralPublicKey),
                wrapped_mtk: b64uEncode(aliceWrap2.wrappedMtk),
              },
            ],
            encrypted_metadata: b64uEncode(tMetaEnc2),
          }),
        })
      ).status,
      200,
    );

    assert.equal(
      (
        await bob.req(`/api/transfers/${teamTx2}/decrypt-inbound`, {
          method: "POST",
        })
      ).status,
      403,
    );
    const aliceDec2 = await alice.req(
      `/api/transfers/${teamTx2}/decrypt-inbound`,
      { method: "POST" },
    );
    assert.equal(aliceDec2.status, 200);
    const aliceMtk2 = await unwrapMtkForMember(
      b64uDecode(aliceDec2.json.wrapped_mtk),
      b64uDecode(aliceDec2.json.ephemeral_public_key),
      aliceIdentityPriv,
      teamTx2,
      aliceBundle.id,
    );
    const aliceKeys2 = await deriveTransferKeys(aliceMtk2, teamTx2);
    const alicePlain2 = await decryptAesGcm(
      aliceKeys2.payloadKey,
      new Uint8Array(
        await (await fetch(aliceDec2.json.download_urls[0])).arrayBuffer(),
      ),
      buildChunkAad(teamTx2, 0, true),
    );
    assert.deepEqual(alicePlain2, tSecret2);

    // Explicit envelope shredding check on manual burn of teamTx1
    const burnTeamRes = await alice.req(`/api/transfers/${teamTx1}/burn`, {
      method: "POST",
    });
    assert.equal(burnTeamRes.status, 200);
    await assertS3Gone(s3, teamTx1, 1);
    const envCountRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM transfer_key_envelopes WHERE transfer_id = $1`,
      [teamTx1],
    );
    assert.equal(envCountRes.rows[0].cnt, 0);

    // Re-verify both Alice and Bob SHA-256 audit chains remain 100% intact
    const aliceChainFinal = await alice.req("/api/audit?verify=1");
    assert.equal(aliceChainFinal.status, 200);
    assert.equal(
      await verifyAuditChainEntries(aliceChainFinal.json.events, aliceBundle.id),
      aliceChainFinal.json.events.length,
    );

    const bobChainFinal = await bob.req("/api/audit?verify=1");
    assert.equal(bobChainFinal.status, 200);
    assert.equal(
      await verifyAuditChainEntries(bobChainFinal.json.events, bobBundle.id),
      bobChainFinal.json.events.length,
    );

    console.log(
      "[13/29] Organizations, RBAC, multi-recipient X25519 Team Dropboxes & revocation passed",
    );

    // 14. Public Growth Site (/, /how-it-works, /product/*, /solutions/*, /compare/*, /help, /docs, /about, /changelog, /verify, /sitemap.xml) & Passkey PRF Vault APIs
    for (const [pubPath, marker] of [
      ["/", "6-digit email verification"],
      ["/how-it-works", "What Gateward never sees"],
      ["/product/send", "In-browser image redaction"],
      ["/product/dropboxes", "Checklist-style named file slots"],
      ["/product/rooms", "Two-way back-and-forth without logins"],
      ["/product/matters", "Private encrypted Client Folders"],
      ["/solutions", "CPA & Tax Advisory Firms"],
      ["/solutions/accounting", "Collect tax documents in seconds"],
      ["/solutions/legal", "Confidential closing rooms"],
      ["/solutions/agencies", "production secrets into Slack"],
      ["/solutions/it-security", "Custom Storage (S3 & Cloudflare R2)"],
      ["/compare/email", "Standard email attachments"],
      ["/compare/cloud-drives", "Google Drive & Dropbox"],
      ["/compare/client-portals", "Traditional client portals"],
      ["/help", "How do I open a private link"],
      ["/docs", "Scoped developer API keys"],
      ["/about", "Complex engine, simple surface"],
      ["/changelog", "Auditor Compliance Packs"],
      ["/verify", "Cryptographic Inspector Lab"],
    ]) {
      const pubR1 = await fetch(`${BASE_URL}${pubPath}`);
      const pubR2 = await fetch(`${BASE_URL}${pubPath}`);
      assert.equal(pubR1.status, 200, `${pubPath} expected 200`);
      const pubHtml = await pubR1.text();
      const pn1 = extractCspNonce(pubR1.headers.get("content-security-policy"));
      const pn2 = extractCspNonce(pubR2.headers.get("content-security-policy"));
      assert.ok(pn1 && pn2 && pn1 !== pn2, `${pubPath} CSP nonces must rotate`);
      assert.equal(pubR1.headers.get("referrer-policy"), "no-referrer");
      assert.ok(
        pubHtml.includes(marker) ||
        pubHtml.includes(marker.replaceAll("&", "&amp;")),
        `${pubPath} missing expected marker: ${marker}`,
      );
      assert.equal(
        pubHtml.includes('style="'),
        false,
        `${pubPath} must not emit inline style attributes`,
      );
    }

    const sitemapRes = await fetch(`${BASE_URL}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200, "/sitemap.xml expected 200");
    const sitemapXml = await sitemapRes.text();
    for (const expectedSitemapPath of [
      "/how-it-works",
      "/product/send",
      "/product/matters",
      "/solutions/accounting",
      "/solutions/it-security",
      "/compare/email",
      "/help",
      "/docs",
      "/about",
      "/changelog",
    ]) {
      assert.ok(
        sitemapXml.includes(expectedSitemapPath),
        `/sitemap.xml missing expected route ${expectedSitemapPath}`,
      );
    }
    assert.equal(
      sitemapXml.includes("localhost"),
      false,
      "/sitemap.xml must never emit localhost URLs",
    );

    const pkOptionsRes = await alice.req("/api/auth/passkeys/register/options", {
      method: "POST",
    });
    assert.equal(pkOptionsRes.status, 200);
    assert.ok(
      pkOptionsRes.json.options?.extensions?.prf !== undefined,
      "Expected registration options to advertise WebAuthn PRF extension",
    );

    const testCredId = `e2e-prf-cred-${suffix}`;
    await pool.query(
      `INSERT INTO passkeys (id, user_id, public_key, counter, prf_supported, label)
       VALUES ($1, $2, $3, 0, FALSE, 'E2E PRF Key')`,
      [
        testCredId,
        aliceBundle.id,
        Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))),
      ],
    );

    const badSaltEnroll = await alice.req("/api/auth/passkeys/prf/enroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        credential_id: testCredId,
        prf_salt: b64uEncode(webcrypto.getRandomValues(new Uint8Array(16))),
        prf_wrapped_vault_key: b64uEncode(
          webcrypto.getRandomValues(new Uint8Array(109)),
        ),
      }),
    });
    assert.equal(badSaltEnroll.status, 400);

    const validPrfSaltB64 = b64uEncode(
      webcrypto.getRandomValues(new Uint8Array(32)),
    );
    const validPrfBlobB64 = b64uEncode(
      webcrypto.getRandomValues(new Uint8Array(109)),
    );

    const crossUserEnroll = await bob.req("/api/auth/passkeys/prf/enroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        credential_id: testCredId,
        prf_salt: validPrfSaltB64,
        prf_wrapped_vault_key: validPrfBlobB64,
      }),
    });
    assert.equal(crossUserEnroll.status, 404);

    const aliceEnrollRes = await alice.req("/api/auth/passkeys/prf/enroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        credential_id: testCredId,
        prf_salt: validPrfSaltB64,
        prf_wrapped_vault_key: validPrfBlobB64,
      }),
    });
    assert.equal(aliceEnrollRes.status, 200);
    assert.equal(aliceEnrollRes.json.enrolled, true);
    assert.equal(aliceEnrollRes.json.prf_supported, true);

    const prfCredsRes = await alice.req("/api/auth/passkeys/prf/credentials");
    assert.equal(prfCredsRes.status, 200);
    assert.ok(prfCredsRes.json.challenge && prfCredsRes.json.rp_id);
    const matchedPrf = prfCredsRes.json.credentials.find(
      (c) => c.id === testCredId,
    );
    assert.ok(matchedPrf, "Expected enrolled PRF credential in GET /credentials");
    assert.equal(matchedPrf.prf_salt, validPrfSaltB64);
    assert.equal(matchedPrf.prf_wrapped_vault_key, validPrfBlobB64);

    const pkListRes = await alice.req("/api/auth/passkeys");
    assert.equal(pkListRes.status, 200);
    const listedPk = pkListRes.json.passkeys.find((p) => p.id === testCredId);
    assert.ok(listedPk);
    assert.equal(listedPk.prfSupported, true);
    assert.equal(listedPk.prfEnrolled, true);

    const deletePrfRes = await alice.req("/api/auth/passkeys/prf/enroll", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential_id: testCredId }),
    });
    assert.equal(deletePrfRes.status, 200);
    assert.equal(deletePrfRes.json.enrolled, false);

    const prfCredsAfterDelete = await alice.req(
      "/api/auth/passkeys/prf/credentials",
    );
    assert.equal(prfCredsAfterDelete.status, 200);
    assert.equal(prfCredsAfterDelete.json.credentials.length, 0);

    console.log(
      "[14/29] Interactive /verify, /solutions, refreshed / & Passkey PRF Vault APIs passed",
    );

    // 15. Resumable Multi-GiB Uploads, S3 Chunk Verification, Concurrency Race & Orphan Reaper
    const FIVE_MIB = 5 * 1024 * 1024;
    const resumeTotalSize = FIVE_MIB + 64;
    const resumeInit = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 2,
        total_size_bytes: resumeTotalSize,
        ttl_seconds: 86400,
        burn_after_view: false,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(resumeInit.status, 201);
    const tResumeId = resumeInit.json.transfer_uuid;
    createdTransferIds.push(tResumeId);

    const rMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const rKeys = await deriveTransferKeys(rMtk, tResumeId);
    const rChunk0Plain = new Uint8Array(FIVE_MIB);
    for (let offset = 0; offset < FIVE_MIB; offset += 65_536) {
      webcrypto.getRandomValues(
        rChunk0Plain.subarray(offset, Math.min(offset + 65_536, FIVE_MIB)),
      );
    }
    const rChunk1Plain = webcrypto.getRandomValues(new Uint8Array(64));
    const rChunk0Enc = await encryptAesGcm(
      rKeys.payloadKey,
      rChunk0Plain,
      buildChunkAad(tResumeId, 0, false),
    );
    const rChunk1Enc = await encryptAesGcm(
      rKeys.payloadKey,
      rChunk1Plain,
      buildChunkAad(tResumeId, 1, true),
    );
    const rMetaEnc = await encryptAesGcm(
      rKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "file",
          filename: "resumable-test.bin",
          mimeType: "application/octet-stream",
          originalSizeBytes: resumeTotalSize,
          chunkCount: 2,
          chunkSizeBytes: FIVE_MIB,
        }),
      ),
      textEncoder.encode(tResumeId),
    );

    // Upload ONLY chunk 0 -> /complete must reject missing chunk 1
    assert.equal(
      (
        await fetch(resumeInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: rChunk0Enc,
        })
      ).status,
      200,
    );
    const incompleteComplete = await alice.req(
      `/api/transfers/${tResumeId}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ encrypted_metadata: b64uEncode(rMetaEnc) }),
      },
    );
    assert.equal(incompleteComplete.status, 400);
    assert.deepEqual(incompleteComplete.json.missing_chunks, [1]);

    // Call /resume -> should return uploaded=[0], missing=[1], and PUT URL ONLY for chunk 1
    const resumeRes = await alice.req(`/api/transfers/${tResumeId}/resume`, {
      method: "POST",
    });
    assert.equal(resumeRes.status, 200);
    assert.deepEqual(resumeRes.json.uploaded_chunks, [0]);
    assert.deepEqual(resumeRes.json.missing_chunks, [1]);
    assert.equal(resumeRes.json.upload_urls["0"], undefined);
    assert.ok(resumeRes.json.upload_urls["1"]);

    // Finish uploading chunk 1 using resumed URL, then /complete succeeds & persists transfer_chunks
    assert.equal(
      (
        await fetch(resumeRes.json.upload_urls["1"], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: rChunk1Enc,
        })
      ).status,
      200,
    );
    const goodComplete = await alice.req(
      `/api/transfers/${tResumeId}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ encrypted_metadata: b64uEncode(rMetaEnc) }),
      },
    );
    assert.equal(goodComplete.status, 200);

    const tcRows = await pool.query(
      `SELECT chunk_index, size_bytes FROM transfer_chunks WHERE transfer_id = $1 ORDER BY chunk_index ASC`,
      [tResumeId],
    );
    assert.equal(tcRows.rows.length, 2);
    assert.equal(Number(tcRows.rows[0].size_bytes), FIVE_MIB + 28);
    assert.equal(Number(tcRows.rows[1].size_bytes), 64 + 28);

    const dCspRes = await fetch(`${BASE_URL}/d/${tResumeId}`);
    assert.equal(dCspRes.status, 200);
    assert.ok(
      (dCspRes.headers.get("content-security-policy") ?? "").includes(
        "worker-src 'self'",
      ),
    );

    // Concurrency Race Stress Test on Burn-After-View (8 parallel /reveal requests -> strictly 1 winner)
    const racePayload = textEncoder.encode("burn-concurrency-race-secret");
    const raceInit = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: racePayload.byteLength,
        ttl_seconds: 86400,
        burn_after_view: true,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(raceInit.status, 201);
    const tRaceId = raceInit.json.transfer_uuid;
    createdTransferIds.push(tRaceId);
    const raceMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const raceKeys = await deriveTransferKeys(raceMtk, tRaceId);
    const raceChunkEnc = await encryptAesGcm(
      raceKeys.payloadKey,
      racePayload,
      buildChunkAad(tRaceId, 0, true),
    );
    const raceMetaEnc = await encryptAesGcm(
      raceKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "secret",
          mimeType: "text/plain; charset=utf-8",
          originalSizeBytes: racePayload.byteLength,
          chunkCount: 1,
          chunkSizeBytes: FIVE_MIB,
        }),
      ),
      textEncoder.encode(tRaceId),
    );
    assert.equal(
      (
        await fetch(raceInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: raceChunkEnc,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await alice.req(`/api/transfers/${tRaceId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ encrypted_metadata: b64uEncode(raceMetaEnc) }),
        })
      ).status,
      200,
    );

    const raceResults = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        fetch(`${BASE_URL}/api/transfers/${tRaceId}/reveal`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": `198.51.100.${150 + idx}`,
          },
          body: "{}",
        }).then(async (res) => ({
          status: res.status,
          json: await res.json().catch(() => null),
        })),
      ),
    );
    const raceStatuses = raceResults.map((r) => r.status);
    assert.equal(
      raceStatuses.filter((s) => s === 200).length,
      1,
      `Expected strictly 1 winner from 8 concurrent reveals, got: ${raceStatuses.join(",")}`,
    );
    assert.equal(raceStatuses.filter((s) => s === 410).length, 7);
    const raceWinner = raceResults.find((r) => r.status === 200);
    assert.ok(raceWinner?.json?.burn_token);

    // Reaper must respect burn_grace_until lease until /confirm-burn completes
    const graceCheck = await pool.query(
      `SELECT status, burn_grace_until, storage_purged_at FROM transfers WHERE id = $1`,
      [tRaceId],
    );
    assert.equal(graceCheck.rows[0].status, "burned");
    assert.ok(graceCheck.rows[0].burn_grace_until !== null);
    assert.equal(graceCheck.rows[0].storage_purged_at, null);

    await fetch(`${BASE_URL}/api/internal/reaper`, {
      method: "POST",
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    });
    await assertS3Present(s3, tRaceId);

    // Unauthenticated /confirm-burn without valid burn_token must reject 403 and preserve S3 ciphertext
    const unauthConfirmRaceRes = await fetch(
      `${BASE_URL}/api/transfers/${tRaceId}/confirm-burn`,
      { method: "POST" },
    );
    assert.equal(unauthConfirmRaceRes.status, 403);
    await assertS3Present(s3, tRaceId);

    const confirmRaceRes = await fetch(
      `${BASE_URL}/api/transfers/${tRaceId}/confirm-burn`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ burn_token: raceWinner.json.burn_token }),
      },
    );
    assert.equal(confirmRaceRes.status, 200);
    await assertS3Gone(s3, tRaceId, 1);

    // Abandoned pending upload orphan sweep via reaper
    const orphanPayload = textEncoder.encode("abandoned-pending-chunk");
    const orphanInit = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: orphanPayload.byteLength,
        ttl_seconds: 86400,
        burn_after_view: false,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(orphanInit.status, 201);
    const tOrphanId = orphanInit.json.transfer_uuid;
    createdTransferIds.push(tOrphanId);
    assert.equal(
      (
        await fetch(orphanInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: new Uint8Array(orphanPayload.byteLength + 28),
        })
      ).status,
      200,
    );
    await assertS3Present(s3, tOrphanId);
    await pool.query(
      `UPDATE transfers SET created_at = NOW() - INTERVAL '25 hours' WHERE id = $1`,
      [tOrphanId],
    );
    const reaperOrphanRes = await fetch(`${BASE_URL}/api/internal/reaper`, {
      method: "POST",
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    });
    assert.equal(reaperOrphanRes.status, 200);
    const reaperOrphanJson = await reaperOrphanRes.json();
    assert.ok(reaperOrphanJson.pending_orphans_purged >= 1);
    await assertS3Gone(s3, tOrphanId, 1);

    console.log(
      "[15/29] Resumable chunks, S3 verify, Burn-After-View concurrency race & orphan reaper passed",
    );

    // 16. Developer Platform: Scoped API Keys, SSRF Guard, Signed Webhooks & Zero-Knowledge CLI
    const limitedKeyRes = await alice.req("/api/developer/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "E2E Limited Scope Key",
        scopes: ["transfers:write", "audit:read"],
        expires_in_days: 7,
      }),
    });
    assert.equal(limitedKeyRes.status, 201);
    const limitedKeyId = limitedKeyRes.json.api_key.id;
    const limitedKeyToken = limitedKeyRes.json.token;
    assert.ok(limitedKeyToken.startsWith("gw_live_"));

    // API key must NOT access session-only /api/developer/* key/webhook management routes
    const devKeyViaBearer = await fetch(`${BASE_URL}/api/developer/keys`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${limitedKeyToken}`,
      },
      body: JSON.stringify({
        name: "Privilege Escalation Attempt",
        scopes: ["orgs:manage"],
      }),
    });
    assert.equal(devKeyViaBearer.status, 401);

    // Scope enforcement checks
    const forbiddenListRes = await fetch(`${BASE_URL}/api/transfers`, {
      headers: { Authorization: `Bearer ${limitedKeyToken}` },
    });
    assert.equal(forbiddenListRes.status, 403);
    const forbiddenListJson = await forbiddenListRes.json();
    assert.equal(forbiddenListJson.code, "INSUFFICIENT_SCOPE");
    assert.equal(forbiddenListJson.required_scope, "transfers:read");

    const forbiddenDropboxRes = await fetch(`${BASE_URL}/api/dropboxes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${limitedKeyToken}`,
      },
      body: JSON.stringify({
        title: "Unauthorized API Dropbox",
        max_size_bytes: 1024,
        max_submissions: 1,
        ttl_seconds: 3600,
      }),
    });
    assert.equal(forbiddenDropboxRes.status, 403);
    assert.equal((await forbiddenDropboxRes.json()).code, "INSUFFICIENT_SCOPE");

    const scopedAuditRes = await fetch(`${BASE_URL}/api/audit?scope=mine`, {
      headers: { Authorization: `Bearer ${limitedKeyToken}` },
    });
    assert.equal(scopedAuditRes.status, 200);

    const revokeKeyRes = await alice.req(`/api/developer/keys/${limitedKeyId}`, {
      method: "DELETE",
    });
    assert.equal(revokeKeyRes.status, 200);
    assert.equal(revokeKeyRes.json.revoked, true);

    const revokedKeyUse = await fetch(`${BASE_URL}/api/audit?scope=mine`, {
      headers: { Authorization: `Bearer ${limitedKeyToken}` },
    });
    assert.equal(revokedKeyUse.status, 401);

    // SSRF rejection tests on /api/developer/webhooks
    for (const ssrfTarget of [
      "http://169.254.169.254/latest/meta-data/",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.1/hook",
      "https://192.168.1.1/hook",
      "http://[::ffff:169.254.169.254]/latest",
    ]) {
      const badHook = await alice.req("/api/developer/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: ssrfTarget,
          events: ["transfer.created"],
        }),
      });
      assert.equal(
        badHook.status,
        400,
        `Expected SSRF guard to reject ${ssrfTarget}`,
      );
    }

    // Create full CLI key, start local mock webhook receiver, run CLI send -> receive -> dispatch -> audit verify
    const cliKeyRes = await alice.req("/api/developer/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "E2E CLI Key",
        scopes: ["transfers:write", "transfers:read", "audit:read"],
      }),
    });
    assert.equal(cliKeyRes.status, 201);
    const cliKeyToken = cliKeyRes.json.token;

    const receivedWebhooks = [];
    const mockWebhookServer = http.createServer((req, res) => {
      const bodyChunks = [];
      req.on("data", (chunk) => bodyChunks.push(chunk));
      req.on("end", () => {
        const rawBody = Buffer.concat(bodyChunks).toString("utf8");
        receivedWebhooks.push({
          headers: req.headers,
          rawBody,
          parsed: JSON.parse(rawBody),
        });
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ received: true }));
      });
    });

    const cliTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gateward-cli-e2e-"));
    try {
      await new Promise((resolve) =>
        mockWebhookServer.listen(0, "127.0.0.1", resolve),
      );
      const mockAddr = mockWebhookServer.address();
      assert.ok(mockAddr && typeof mockAddr === "object");
      const webhookTargetUrl = `http://127.0.0.1:${mockAddr.port}/gateward-hook`;

      const registerHookRes = await alice.req("/api/developer/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: webhookTargetUrl,
          events: [
            "transfer.created",
            "transfer.revealed",
            "transfer.burned",
            "transfer.pin_locked",
          ],
        }),
      });
      assert.equal(registerHookRes.status, 201);
      const webhookId = registerHookRes.json.webhook.id;
      const webhookSecret = registerHookRes.json.signing_secret;
      assert.ok(webhookSecret.startsWith("whsec_"));

      const sampleFilePath = path.join(cliTempDir, "secret-cli.bin");
      const outDir = path.join(cliTempDir, "received");
      const sampleBytes = Buffer.concat([
        Buffer.from("gateward-cli-zero-knowledge-payload:"),
        Buffer.from(webcrypto.getRandomValues(new Uint8Array(4096))),
      ]);
      fs.writeFileSync(sampleFilePath, sampleBytes);

      const cliSendRaw = execFileSync(
        process.execPath,
        [
          "bin/gateward.mjs",
          "send",
          sampleFilePath,
          "--burn",
          "--pin",
          "246810",
          "--ttl",
          "1h",
          "--api-key",
          cliKeyToken,
          "--server",
          BASE_URL,
          "--json",
        ],
        { cwd: process.cwd(), encoding: "utf8" },
      );
      const cliSendJson = JSON.parse(cliSendRaw.trim());
      assert.ok(cliSendJson.transfer_uuid && cliSendJson.url.includes("#"));
      createdTransferIds.push(cliSendJson.transfer_uuid);

      const infoRes = await fetch(
        `${BASE_URL}/api/transfers/${cliSendJson.transfer_uuid}/info`,
      );
      assert.equal(infoRes.status, 200);
      const infoJson = await infoRes.json();
      assert.equal(infoJson.available, true);
      assert.equal(infoJson.burn_after_view, true);
      assert.equal(infoJson.pin_required, true);
      assert.ok(infoJson.pin_salt);

      execFileSync(
        process.execPath,
        [
          "bin/gateward.mjs",
          "receive",
          cliSendJson.url,
          "--pin",
          "246810",
          "--out",
          outDir,
        ],
        { cwd: process.cwd(), encoding: "utf8" },
      );

      const decryptedOutBytes = fs.readFileSync(
        path.join(outDir, "secret-cli.bin"),
      );
      assert.equal(Buffer.compare(decryptedOutBytes, sampleBytes), 0);
      await assertS3Gone(s3, cliSendJson.transfer_uuid, 1);

      // Dispatch webhook outbox deliveries & verify HMAC-SHA-256 signatures
      const dispatchRes = await fetch(
        `${BASE_URL}/api/internal/webhooks/dispatch`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${CRON_SECRET}` },
        },
      );
      assert.equal(dispatchRes.status, 200);
      const dispatchJson = await dispatchRes.json();
      assert.ok(dispatchJson.delivered >= 3);
      assert.equal(dispatchJson.failed, 0);
      assert.equal(dispatchJson.dead_letter, 0);

      const hookEvents = new Set(receivedWebhooks.map((w) => w.parsed.event));
      assert.ok(hookEvents.has("transfer.created"));
      assert.ok(hookEvents.has("transfer.revealed"));
      assert.ok(hookEvents.has("transfer.burned"));

      for (const delivery of receivedWebhooks) {
        const sigHeader = String(delivery.headers["x-gateward-signature"] ?? "");
        const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sigHeader);
        assert.ok(match, `Invalid webhook signature header: ${sigHeader}`);
        const expectedHex = createHmac("sha256", webhookSecret)
          .update(`${match[1]}.${delivery.rawBody}`)
          .digest("hex");
        assert.equal(match[2], expectedHex);
        assert.equal(delivery.rawBody.includes("secret-cli.bin"), false);
        assert.equal(delivery.rawBody.includes("246810"), false);
      }

      const deliveriesLogRes = await alice.req(
        `/api/developer/webhooks/${webhookId}/deliveries`,
      );
      assert.equal(deliveriesLogRes.status, 200);
      assert.ok(
        deliveriesLogRes.json.deliveries.length >= 3 &&
        deliveriesLogRes.json.deliveries.every(
          (d) => d.status === "delivered",
        ),
      );

      // Offline CLI audit chain verifier (valid -> exit 0, tampered -> exit 1)
      const exportAuditRes = await fetch(`${BASE_URL}/api/audit?verify=1`, {
        headers: { Authorization: `Bearer ${cliKeyToken}` },
      });
      assert.equal(exportAuditRes.status, 200);
      const exportAuditJson = await exportAuditRes.json();
      const auditJsonPath = path.join(cliTempDir, "audit-export.json");
      const tamperedAuditPath = path.join(cliTempDir, "audit-tampered.json");
      fs.writeFileSync(auditJsonPath, JSON.stringify(exportAuditJson));

      const verifyValidOut = execFileSync(
        process.execPath,
        ["bin/gateward.mjs", "audit", "verify", auditJsonPath],
        { cwd: process.cwd(), encoding: "utf8" },
      );
      assert.ok(verifyValidOut.includes("VALID audit chain"));

      const tamperedCopy = structuredClone(exportAuditJson);
      tamperedCopy.events[0].event_type = "burned_auto";
      fs.writeFileSync(tamperedAuditPath, JSON.stringify(tamperedCopy));

      let tamperedExitCode = 0;
      try {
        execFileSync(
          process.execPath,
          ["bin/gateward.mjs", "audit", "verify", tamperedAuditPath],
          { cwd: process.cwd(), encoding: "utf8", stdio: "pipe" },
        );
      } catch (err) {
        tamperedExitCode = err.status ?? 1;
      }
      assert.equal(tamperedExitCode, 1);
    } finally {
      mockWebhookServer.close();
      fs.rmSync(cliTempDir, { recursive: true, force: true });
    }

    console.log(
      "[16/29] Scoped API keys, SSRF guard, signed webhooks & zero-knowledge CLI passed",
    );

    // 17. Enterprise Governance: Org Policies, Governance Audit Chain, Ed25519 Receipts & Session/Password Lifecycle
    const strictPolicyRes = await alice.req(`/api/orgs/${orgId}/policies`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        require_pin: true,
        require_split_key_email: false,
        force_burn_after_view: true,
        max_ttl_seconds: 3600,
        allowed_recipient_domains: ["allowed.test"],
      }),
    });
    assert.equal(strictPolicyRes.status, 200);
    assert.equal(strictPolicyRes.json.policy.requirePin, true);

    const policyMissingPin = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 16,
        ttl_seconds: 3600,
        burn_after_view: true,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(policyMissingPin.status, 403);
    assert.equal(policyMissingPin.json.code, "ORG_POLICY_VIOLATION");
    assert.equal(policyMissingPin.json.rule, "require_pin");

    const govPinSalt = webcrypto.getRandomValues(new Uint8Array(16));
    const govPinKeys = await deriveSplitPinKeys("556677", govPinSalt);
    const policyNonBurn = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 16,
        ttl_seconds: 3600,
        burn_after_view: false,
        pin_salt: b64uEncode(govPinSalt),
        pin_auth_verifier: b64uEncode(govPinKeys.pinAuthVerifier),
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(policyNonBurn.status, 403);
    assert.equal(policyNonBurn.json.code, "ORG_POLICY_VIOLATION");
    assert.equal(policyNonBurn.json.rule, "force_burn_after_view");

    const policyTtlExceeded = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 16,
        ttl_seconds: 86400,
        burn_after_view: true,
        pin_salt: b64uEncode(govPinSalt),
        pin_auth_verifier: b64uEncode(govPinKeys.pinAuthVerifier),
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(policyTtlExceeded.status, 403);
    assert.equal(policyTtlExceeded.json.code, "ORG_POLICY_VIOLATION");
    assert.equal(policyTtlExceeded.json.rule, "max_ttl_seconds");

    const policyDomainRequiresEmail = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 16,
        ttl_seconds: 3600,
        burn_after_view: true,
        pin_salt: b64uEncode(govPinSalt),
        pin_auth_verifier: b64uEncode(govPinKeys.pinAuthVerifier),
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(policyDomainRequiresEmail.status, 403);
    assert.equal(policyDomainRequiresEmail.json.code, "ORG_POLICY_VIOLATION");
    assert.equal(policyDomainRequiresEmail.json.rule, "allowed_recipient_domains");

    const policyDisallowedDomain = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 16,
        ttl_seconds: 3600,
        burn_after_view: true,
        pin_salt: b64uEncode(govPinSalt),
        pin_auth_verifier: b64uEncode(govPinKeys.pinAuthVerifier),
        delivery_mode: "split_key_email",
        server_key_share: b64uEncode(webcrypto.getRandomValues(new Uint8Array(32))),
        recipient_email: "outsider@blocked.test",
      }),
    });
    assert.equal(policyDisallowedDomain.status, 403);
    assert.equal(policyDisallowedDomain.json.rule, "allowed_recipient_domains");

    const policyCompliantInit = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 16,
        ttl_seconds: 3600,
        burn_after_view: true,
        pin_salt: b64uEncode(govPinSalt),
        pin_auth_verifier: b64uEncode(govPinKeys.pinAuthVerifier),
        delivery_mode: "split_key_email",
        server_key_share: b64uEncode(webcrypto.getRandomValues(new Uint8Array(32))),
        recipient_email: "partner@allowed.test",
      }),
    });
    assert.equal(policyCompliantInit.status, 201);
    createdTransferIds.push(policyCompliantInit.json.transfer_uuid);

    const policyDropboxTtl = await alice.req("/api/dropboxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Policy Constrained Org Box",
        organization_id: orgId,
        max_size_bytes: 1024 * 1024,
        max_submissions: 5,
        ttl_seconds: 86400,
      }),
    });
    assert.equal(policyDropboxTtl.status, 403);
    assert.equal(policyDropboxTtl.json.code, "ORG_POLICY_VIOLATION");
    assert.equal(policyDropboxTtl.json.rule, "max_ttl_seconds");

    const resetPolicyRes = await alice.req(`/api/orgs/${orgId}/policies`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        require_pin: false,
        require_split_key_email: false,
        force_burn_after_view: false,
        max_ttl_seconds: null,
        allowed_recipient_domains: [],
      }),
    });
    assert.equal(resetPolicyRes.status, 200);

    // Governance Audit Chain verification (org scope)
    const govOrgAuditRes = await alice.req(
      `/api/audit/governance?scope=org&org_id=${orgId}&verify=1`,
    );
    assert.equal(govOrgAuditRes.status, 200);
    const govOrgEvents = govOrgAuditRes.json.events;
    assert.ok(govOrgEvents.some((e) => e.event_type === "member.invited"));
    assert.ok(govOrgEvents.some((e) => e.event_type === "member.accepted"));
    assert.ok(govOrgEvents.some((e) => e.event_type === "member.revoked"));
    assert.ok(govOrgEvents.some((e) => e.event_type === "policy.updated"));

    function sortJsonValueCanonical(val) {
      if (Array.isArray(val)) return val.map(sortJsonValueCanonical);
      if (typeof val === "object" && val !== null) {
        const out = {};
        for (const k of Object.keys(val).sort()) {
          if (val[k] !== undefined) out[k] = sortJsonValueCanonical(val[k]);
        }
        return out;
      }
      return val;
    }

    async function assertGovernanceChainValid(events, expectedScopeType, expectedScopeId) {
      let prev = "0".repeat(64);
      for (const ev of events) {
        assert.equal(ev.scope_type, expectedScopeType);
        assert.equal(ev.scope_id, expectedScopeId);
        assert.equal(ev.prev_event_hash, prev);
        const canonical = [
          "gateward-gov-audit-v1",
          String(ev.seq),
          ev.id,
          ev.scope_type,
          ev.scope_id,
          ev.actor_user_id ?? "",
          ev.event_type,
          ev.target_id ?? "",
          JSON.stringify(sortJsonValueCanonical(ev.metadata ?? {})),
          String(ev.ip_hash_prefix ?? "").slice(0, 12),
          new Date(ev.created_at).toISOString(),
          ev.prev_event_hash,
        ].join("|");
        const digest = await subtle.digest("SHA-256", textEncoder.encode(canonical));
        assert.equal(ev.event_hash, Buffer.from(digest).toString("hex"));
        prev = ev.event_hash;
      }
    }

    await assertGovernanceChainValid(govOrgEvents, "org", orgId);

    // Ed25519 Signed Shredding Receipt + offline CLI verification
    const receiptInit = await alice.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 11,
        ttl_seconds: 3600,
        burn_after_view: true,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(receiptInit.status, 201);
    const receiptTxId = receiptInit.json.transfer_uuid;
    createdTransferIds.push(receiptTxId);
    const rptMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const rptKeys = await deriveTransferKeys(rptMtk, receiptTxId);
    const rptChunkEnc = await encryptAesGcm(
      rptKeys.payloadKey,
      textEncoder.encode("shred-proof"),
      buildChunkAad(receiptTxId, 0, true),
    );
    const rptMetaEnc = await encryptAesGcm(
      rptKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "secret",
          mimeType: "text/plain",
          originalSizeBytes: 11,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(receiptTxId),
    );
    assert.equal(
      (
        await fetch(receiptInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: rptChunkEnc,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await alice.req(`/api/transfers/${receiptTxId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ encrypted_metadata: b64uEncode(rptMetaEnc) }),
        })
      ).status,
      200,
    );
    const rptRevealRes = await alice.req(`/api/transfers/${receiptTxId}/reveal`, {
      method: "POST",
    });
    assert.equal(rptRevealRes.status, 200);
    assert.ok(rptRevealRes.json.burn_token);
    assert.equal(
      (
        await alice.req(`/api/transfers/${receiptTxId}/confirm-burn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ burn_token: rptRevealRes.json.burn_token }),
        })
      ).status,
      200,
    );

    const wellKnownKeysRes = await fetch(`${BASE_URL}/api/well-known/receipt-keys`);
    assert.equal(wellKnownKeysRes.status, 200);
    const wellKnownKeysJson = await wellKnownKeysRes.json();
    const rawReceiptPubB64 = wellKnownKeysJson.keys[0].public_key_raw;
    assert.ok(rawReceiptPubB64);

    const receiptRes = await alice.req(`/api/transfers/${receiptTxId}/receipt`);
    assert.equal(receiptRes.status, 200);
    assert.equal(receiptRes.json.algorithm, "Ed25519");
    assert.equal(receiptRes.json.receipt.status, "burned");
    assert.equal(receiptRes.json.receipt.envelopes_purged, true);
    assert.ok(receiptRes.json.receipt.storage_purged_at);
    assert.ok(receiptRes.json.receipt.audit_event_hashes.length >= 2);

    const receiptTempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "gateward-receipt-e2e-"),
    );
    try {
      const receiptPath = path.join(receiptTempDir, "receipt.json");
      const tamperedReceiptPath = path.join(receiptTempDir, "receipt-bad.json");
      fs.writeFileSync(receiptPath, JSON.stringify(receiptRes.json));

      const cliReceiptOut = execFileSync(
        process.execPath,
        [
          "bin/gateward.mjs",
          "receipt",
          "verify",
          receiptPath,
          "--pubkey",
          rawReceiptPubB64,
        ],
        { cwd: process.cwd(), encoding: "utf8" },
      );
      assert.ok(cliReceiptOut.includes("VALID Ed25519 receipt"));

      const tamperedReceiptCopy = structuredClone(receiptRes.json);
      tamperedReceiptCopy.receipt.envelopes_purged = false;
      fs.writeFileSync(tamperedReceiptPath, JSON.stringify(tamperedReceiptCopy));

      let badReceiptExit = 0;
      try {
        execFileSync(
          process.execPath,
          [
            "bin/gateward.mjs",
            "receipt",
            "verify",
            tamperedReceiptPath,
            "--pubkey",
            rawReceiptPubB64,
          ],
          { cwd: process.cwd(), encoding: "utf8", stdio: "pipe" },
        );
      } catch (err) {
        badReceiptExit = err.status ?? 1;
      }
      assert.equal(badReceiptExit, 1);
    } finally {
      fs.rmSync(receiptTempDir, { recursive: true, force: true });
    }

    // Active Session Lifecycle + Zero-Knowledge Authenticated Change Password Preserving Labels
    const bobSecondJar = new ClientJar("198.51.100.77");
    const bobSecondLogin = await bobSecondJar.req("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        email: bobBundle.email,
        auth_verifier: b64uEncode(bobBundle.authVerifier),
      }),
    });
    assert.equal(bobSecondLogin.status, 200);

    const bobSessionsRes = await bob.req("/api/auth/sessions");
    assert.equal(bobSessionsRes.status, 200);
    assert.ok(bobSessionsRes.json.sessions.length >= 2);
    assert.ok(
      bobSessionsRes.json.sessions.some(
        (s) => !s.isCurrent && s.userAgentFamily === "Chrome / macOS" && s.ipHashPrefix,
      ),
    );

    const revokeOthersRes = await bob.req("/api/auth/sessions/revoke-others", {
      method: "POST",
    });
    assert.equal(revokeOthersRes.status, 200);
    assert.ok(revokeOthersRes.json.revoked_count >= 1);

    const bobSecondAfterRevoke = await bobSecondJar.req("/api/auth/me");
    assert.equal(bobSecondAfterRevoke.status, 401);

    // Create a labeled transfer under Bob's original password KEK
    const bobLabelInit = await bob.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 9,
        ttl_seconds: 3600,
        burn_after_view: false,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(bobLabelInit.status, 201);
    const bobLabelTxId = bobLabelInit.json.transfer_uuid;
    createdTransferIds.push(bobLabelTxId);

    const bobOldSaltRes = await bob.req("/api/auth/password/labels");
    assert.equal(bobOldSaltRes.status, 200);
    const bobOldSplit = await deriveSplitPasswordKeys(
      bobBundle.password,
      b64uDecode(bobOldSaltRes.json.kdf_salt),
    );
    const bobMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const bobTxKeys = await deriveTransferKeys(bobMtk, bobLabelTxId);
    const bobChunkEnc = await encryptAesGcm(
      bobTxKeys.payloadKey,
      textEncoder.encode("bob-label"),
      buildChunkAad(bobLabelTxId, 0, true),
    );
    const bobMetaEnc = await encryptAesGcm(
      bobTxKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "secret",
          mimeType: "text/plain",
          originalSizeBytes: 9,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(bobLabelTxId),
    );
    const bobLabelPayload = {
      version: 1,
      label: "Bob Rotated Secret Label",
      note: "Preserved across password change",
      tags: ["m8"],
    };
    const bobOldLabelEnc = await encryptAesGcm(
      bobOldSplit.kek,
      textEncoder.encode(JSON.stringify(bobLabelPayload)),
      textEncoder.encode(`gateward-v1-transfer-label|${bobLabelTxId}|${bobBundle.id}`),
    );
    assert.equal(
      (
        await fetch(bobLabelInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: bobChunkEnc,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await bob.req(`/api/transfers/${bobLabelTxId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            encrypted_metadata: b64uEncode(bobMetaEnc),
            encrypted_sender_label: b64uEncode(bobOldLabelEnc),
          }),
        })
      ).status,
      200,
    );

    const labelsFetchRes = await bob.req("/api/auth/password/labels");
    assert.equal(labelsFetchRes.status, 200);
    assert.ok(
      labelsFetchRes.json.labeled_transfers.some((l) => l.id === bobLabelTxId),
    );

    const bobPrivBeforeRotate = await decryptAesGcm(
      bobOldSplit.kek,
      b64uDecode(labelsFetchRes.json.encrypted_private_key),
      textEncoder.encode("gateward-v1-account-privkey-kek"),
    );

    const bobNewPassword = "BobRotated!2026#";
    const bobNewSalt = webcrypto.getRandomValues(new Uint8Array(16));
    const bobNewSplit = await deriveSplitPasswordKeys(bobNewPassword, bobNewSalt);
    const bobNewWrappedPriv = await encryptAesGcm(
      bobNewSplit.kek,
      bobPrivBeforeRotate,
      textEncoder.encode("gateward-v1-account-privkey-kek"),
    );

    const rewrappedLabels = [];
    for (const item of labelsFetchRes.json.labeled_transfers) {
      const dec = await decryptAesGcm(
        bobOldSplit.kek,
        b64uDecode(item.encrypted_sender_label),
        textEncoder.encode(`gateward-v1-transfer-label|${item.id}|${bobBundle.id}`),
      );
      const reEnc = await encryptAesGcm(
        bobNewSplit.kek,
        dec,
        textEncoder.encode(`gateward-v1-transfer-label|${item.id}|${bobBundle.id}`),
      );
      rewrappedLabels.push({
        transfer_id: item.id,
        encrypted_sender_label: b64uEncode(reEnc),
      });
    }

    const changePassRes = await bob.req("/api/auth/password/change", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        current_auth_verifier: b64uEncode(bobOldSplit.authVerifier),
        new_kdf_salt: b64uEncode(bobNewSalt),
        new_auth_verifier: b64uEncode(bobNewSplit.authVerifier),
        new_encrypted_private_key: b64uEncode(bobNewWrappedPriv),
        rewrapped_labels: rewrappedLabels,
      }),
    });
    assert.equal(changePassRes.status, 200);
    assert.ok(changePassRes.json.rewrapped_label_count >= 1);

    // Governance Audit Chain verification (Bob user scope)
    const bobGovAuditRes = await bob.req(
      "/api/audit/governance?scope=user&verify=1",
    );
    assert.equal(bobGovAuditRes.status, 200);
    assert.ok(
      bobGovAuditRes.json.events.some((e) => e.event_type === "session.revoked"),
    );
    assert.ok(
      bobGovAuditRes.json.events.some((e) => e.event_type === "password.changed"),
    );
    await assertGovernanceChainValid(
      bobGovAuditRes.json.events,
      "user",
      bobBundle.id,
    );

    // Old password must be rejected (401), new password must succeed (200) & preserve keys + labels
    const oldPassLoginRes = await new ClientJar("198.51.100.78").req(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: bobBundle.email,
          auth_verifier: b64uEncode(bobOldSplit.authVerifier),
        }),
      },
    );
    assert.equal(oldPassLoginRes.status, 401);

    const bobRotatedJar = new ClientJar("198.51.100.79");
    const newPassLoginRes = await bobRotatedJar.req("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: bobBundle.email,
        auth_verifier: b64uEncode(bobNewSplit.authVerifier),
      }),
    });
    assert.equal(newPassLoginRes.status, 200);

    const bobPrivAfterRotate = await decryptAesGcm(
      bobNewSplit.kek,
      b64uDecode(newPassLoginRes.json.encrypted_private_key),
      textEncoder.encode("gateward-v1-account-privkey-kek"),
    );
    assert.deepEqual(bobPrivAfterRotate, bobPrivBeforeRotate);

    const bobTransfersAfter = await bobRotatedJar.req("/api/transfers");
    assert.equal(bobTransfersAfter.status, 200);
    const matchingBobTx = bobTransfersAfter.json.transfers.find(
      (t) => t.id === bobLabelTxId,
    );
    assert.ok(matchingBobTx?.encrypted_sender_label);
    const decryptedRotatedLabel = JSON.parse(
      textDecoder.decode(
        await decryptAesGcm(
          bobNewSplit.kek,
          b64uDecode(matchingBobTx.encrypted_sender_label),
          textEncoder.encode(`gateward-v1-transfer-label|${bobLabelTxId}|${bobBundle.id}`),
        ),
      ),
    );
    assert.deepEqual(decryptedRotatedLabel, bobLabelPayload);

    console.log(
      "[17/29] Enterprise governance policies, gov audit chain, Ed25519 receipts & session/password lifecycle passed",
    );

    // 18. Advanced Ephemeral Transfer Workflows (M9):
    //     18a: Exact download budget concurrency race & strict status === 'burned' S3 purge guard
    //     18b: Embargoed / scheduled release (425 Too Early -> release, burned -> 410 precedence)
    //     18c: Zero-knowledge structured dropbox intake (plaintext absent in Postgres, recovered client-side)
    //     18d: Accountless encrypted recipient ack (bad token -> 401, post-burn submit -> 201, replay -> 409, manual burn shred)
    const m9SenderEmail = `m9-sender-${Date.now()}@example.com`;
    const m9Password = "M9Workflow$ecret2026!";
    const m9SenderBundle = await createAccountBundle(m9SenderEmail, m9Password);
    const m9SenderJar = new ClientJar("198.51.100.181");
    const m9SignupRes = await m9SenderJar.req("/api/auth/signup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(await solvePowHeaders("auth_signup", m9SenderJar.forwardedIp)),
      },
      body: JSON.stringify({
        email: m9SenderBundle.email,
        kdf_salt: b64uEncode(m9SenderBundle.kdfSalt),
        auth_verifier: b64uEncode(m9SenderBundle.authVerifier),
        public_key: b64uEncode(m9SenderBundle.publicKey),
        encrypted_private_key: b64uEncode(m9SenderBundle.encryptedPrivateKey),
        recovery_encrypted_private_key: b64uEncode(
          m9SenderBundle.recoveryEncryptedPrivateKey,
        ),
        tos_accepted: true,
      }),
    });
    assert.equal(m9SignupRes.status, 201);
    m9SenderBundle.id = m9SignupRes.json.user.id;
    createdUserIds.push(m9SenderBundle.id);
    const m9SenderPriv = await unwrapPrivateKeyWithKek(
      m9Password,
      b64uEncode(m9SenderBundle.kdfSalt),
      b64uEncode(m9SenderBundle.encryptedPrivateKey),
    );

    // 18a. Exact Download Budget (max_downloads = 3): 5-way concurrency race + strict /confirm-burn guard
    const budgetInit = await m9SenderJar.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 14,
        ttl_seconds: 3600,
        burn_after_view: false,
        max_downloads: 3,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(budgetInit.status, 201);
    assert.equal(budgetInit.json.max_downloads, 3);
    const budgetTxId = budgetInit.json.transfer_uuid;
    createdTransferIds.push(budgetTxId);

    const budgetMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const budgetKeys = await deriveTransferKeys(budgetMtk, budgetTxId);
    const budgetChunkEnc = await encryptAesGcm(
      budgetKeys.payloadKey,
      textEncoder.encode("budget-3-check"),
      buildChunkAad(budgetTxId, 0, true),
    );
    const budgetMetaEnc = await encryptAesGcm(
      budgetKeys.metadataKey,
      textEncoder.encode(
        JSON.stringify({
          version: 1,
          kind: "secret",
          mimeType: "text/plain",
          originalSizeBytes: 14,
          chunkCount: 1,
          chunkSizeBytes: 5 * 1024 * 1024,
        }),
      ),
      textEncoder.encode(budgetTxId),
    );
    assert.equal(
      (
        await fetch(budgetInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: budgetChunkEnc,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await m9SenderJar.req(`/api/transfers/${budgetTxId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            encrypted_metadata: b64uEncode(budgetMetaEnc),
          }),
        })
      ).status,
      200,
    );

    // Early /confirm-burn without valid burn_token must reject 403 & preserve S3 object
    const prematureBurn = await fetch(
      `${BASE_URL}/api/transfers/${budgetTxId}/confirm-burn`,
      { method: "POST" },
    );
    assert.equal(prematureBurn.status, 403);
    await assertS3Present(s3, budgetTxId);

    const budgetRaceResults = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        fetch(`${BASE_URL}/api/transfers/${budgetTxId}/reveal`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": `198.51.100.${182 + idx}`,
          },
          body: "{}",
        }).then(async (res) => ({
          status: res.status,
          json: await res.json().catch(() => null),
        })),
      ),
    );
    const budgetOk = budgetRaceResults.filter((r) => r.status === 200);
    const budgetGone = budgetRaceResults.filter((r) => r.status === 410);
    assert.equal(budgetOk.length, 3);
    assert.equal(budgetGone.length, 2);
    assert.deepEqual(
      budgetOk.map((r) => r.json.downloads_remaining).sort((a, b) => b - a),
      [2, 1, 0],
    );
    assert.equal(
      budgetOk.filter((r) => r.json.is_final_download === true).length,
      1,
    );
    const budgetDbRow = await pool.query(
      `SELECT status, download_count FROM transfers WHERE id = $1`,
      [budgetTxId],
    );
    assert.equal(budgetDbRow.rows[0].status, "burned");
    assert.equal(budgetDbRow.rows[0].download_count, 3);

    const budgetFinalWinner = budgetOk.find(
      (r) => r.json.is_final_download === true,
    );
    assert.ok(budgetFinalWinner?.json?.burn_token);
    const finalBurnConfirm = await fetch(
      `${BASE_URL}/api/transfers/${budgetTxId}/confirm-burn`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          burn_token: budgetFinalWinner.json.burn_token,
        }),
      },
    );
    assert.equal(finalBurnConfirm.status, 200);
    await assertS3Gone(s3, budgetTxId);

    // 18b. Embargoed / Scheduled Release (available_at -> 425 -> unlock -> burned -> 410)
    const releaseAt = new Date(Date.now() + 3500).toISOString();
    const embargoInit = await m9SenderJar.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 13,
        ttl_seconds: 3600,
        burn_after_view: true,
        available_at: releaseAt,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(embargoInit.status, 201);
    const embargoTxId = embargoInit.json.transfer_uuid;
    createdTransferIds.push(embargoTxId);

    const embargoMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const embargoKeys = await deriveTransferKeys(embargoMtk, embargoTxId);
    assert.equal(
      (
        await fetch(embargoInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: await encryptAesGcm(
            embargoKeys.payloadKey,
            textEncoder.encode("embargo-hello"),
            buildChunkAad(embargoTxId, 0, true),
          ),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await m9SenderJar.req(`/api/transfers/${embargoTxId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            encrypted_metadata: b64uEncode(
              await encryptAesGcm(
                embargoKeys.metadataKey,
                textEncoder.encode(
                  JSON.stringify({
                    version: 1,
                    kind: "secret",
                    mimeType: "text/plain",
                    originalSizeBytes: 13,
                    chunkCount: 1,
                    chunkSizeBytes: 5 * 1024 * 1024,
                  }),
                ),
                textEncoder.encode(embargoTxId),
              ),
            ),
          }),
        })
      ).status,
      200,
    );

    const embargoInfoBefore = await new ClientJar("198.51.100.188").req(
      `/api/transfers/${embargoTxId}/info`,
    );
    assert.equal(embargoInfoBefore.status, 200);
    assert.equal(embargoInfoBefore.json.embargoed, true);
    assert.ok(embargoInfoBefore.json.available_at);

    const embargoRevealEarly = await new ClientJar("198.51.100.189").req(
      `/api/transfers/${embargoTxId}/reveal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
    );
    assert.equal(embargoRevealEarly.status, 425);
    assert.equal(embargoRevealEarly.json.code, "TRANSFER_NOT_YET_AVAILABLE");

    const embargoOtpEarly = await new ClientJar("198.51.100.190").req(
      `/api/transfers/${embargoTxId}/otp/request`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("otp_request", "198.51.100.190")),
        },
        body: JSON.stringify({ email: "recipient@example.com" }),
      },
    );
    assert.equal(embargoOtpEarly.status, 425);
    assert.equal(embargoOtpEarly.json.code, "TRANSFER_NOT_YET_AVAILABLE");

    const embargoCountBefore = await pool.query(
      `SELECT download_count FROM transfers WHERE id = $1`,
      [embargoTxId],
    );
    assert.equal(embargoCountBefore.rows[0].download_count, 0);

    // Wait past embargo window and verify reveal succeeds + post-burn returns uniform 410 (never 425)
    await new Promise((r) => setTimeout(r, 4000));
    const embargoInfoAfter = await new ClientJar("198.51.100.191").req(
      `/api/transfers/${embargoTxId}/info`,
    );
    assert.equal(embargoInfoAfter.status, 200);
    assert.equal(embargoInfoAfter.json.embargoed, false);

    const embargoRevealOpen = await new ClientJar("198.51.100.192").req(
      `/api/transfers/${embargoTxId}/reveal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
    );
    assert.equal(embargoRevealOpen.status, 200);
    assert.equal(embargoRevealOpen.json.is_final_download, true);

    // 18d (Part 1): Submit encrypted recipient acknowledgement right on the burned transfer!
    assert.equal(embargoRevealOpen.json.sender_public_key, b64uEncode(m9SenderBundle.publicKey));
    assert.ok(embargoRevealOpen.json.ack_token);
    assert.equal(embargoRevealOpen.json.ack_submitted, false);

    // Burned transfer must return 410 on /info and /otp/request (not 425)
    const burnedInfo = await new ClientJar("198.51.100.193").req(
      `/api/transfers/${embargoTxId}/info`,
    );
    assert.equal(burnedInfo.status, 410);
    const burnedOtp = await new ClientJar("198.51.100.194").req(
      `/api/transfers/${embargoTxId}/otp/request`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("otp_request", "198.51.100.194")),
        },
        body: JSON.stringify({ email: "recipient@example.com" }),
      },
    );
    assert.equal(burnedOtp.status, 410);

    // Confirm burn on embargoTxId (S3 gone) BEFORE testing post-burn encrypted ack!
    assert.ok(embargoRevealOpen.json.burn_token);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/transfers/${embargoTxId}/confirm-burn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            burn_token: embargoRevealOpen.json.burn_token,
          }),
        })
      ).status,
      200,
    );
    await assertS3Gone(s3, embargoTxId);

    const ackPlaintext = "Received invoice payload cleanly and verified hash.";
    const ackSealed = await wrapMtkWithInfo(
      textEncoder.encode(ackPlaintext),
      b64uDecode(embargoRevealOpen.json.sender_public_key),
      embargoTxId,
      "gateward-v1-recipient-ack",
      `gateward-v1-recipient-ack:${embargoTxId}`,
    );

    const badAckRes = await new ClientJar("198.51.100.195").req(
      `/api/transfers/${embargoTxId}/ack`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ack_token: "v1.9999999999.InvalidMacSignatureHere",
          ephemeral_public_key: b64uEncode(ackSealed.ephemeralPublicKey),
          encrypted_ack: b64uEncode(ackSealed.wrappedMtk),
        }),
      },
    );
    assert.equal(badAckRes.status, 401);

    const goodAckRes = await new ClientJar("198.51.100.196").req(
      `/api/transfers/${embargoTxId}/ack`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ack_token: embargoRevealOpen.json.ack_token,
          ephemeral_public_key: b64uEncode(ackSealed.ephemeralPublicKey),
          encrypted_ack: b64uEncode(ackSealed.wrappedMtk),
        }),
      },
    );
    assert.equal(goodAckRes.status, 201);

    const replayAckRes = await new ClientJar("198.51.100.197").req(
      `/api/transfers/${embargoTxId}/ack`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ack_token: embargoRevealOpen.json.ack_token,
          ephemeral_public_key: b64uEncode(ackSealed.ephemeralPublicKey),
          encrypted_ack: b64uEncode(ackSealed.wrappedMtk),
        }),
      },
    );
    assert.equal(replayAckRes.status, 409);

    const senderListWithAck = await m9SenderJar.req("/api/transfers");
    assert.equal(senderListWithAck.status, 200);
    const ackRow = senderListWithAck.json.transfers.find(
      (t) => t.id === embargoTxId,
    );
    assert.ok(ackRow?.acknowledgement?.encrypted_ack);
    const decryptedAckBytes = await unwrapMtkWithInfo(
      b64uDecode(ackRow.acknowledgement.encrypted_ack),
      b64uDecode(ackRow.acknowledgement.ephemeral_public_key),
      m9SenderPriv,
      embargoTxId,
      "gateward-v1-recipient-ack",
      `gateward-v1-recipient-ack:${embargoTxId}`,
    );
    assert.equal(textDecoder.decode(decryptedAckBytes), ackPlaintext);

    // Sender manual burn must shred transfer_acknowledgements and block subsequent acks (410)
    const manualAckTxInit = await m9SenderJar.req("/api/transfers/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chunk_count: 1,
        total_size_bytes: 5,
        ttl_seconds: 3600,
        burn_after_view: false,
        delivery_mode: "magic_link",
      }),
    });
    assert.equal(manualAckTxInit.status, 201);
    const manualAckTxId = manualAckTxInit.json.transfer_uuid;
    createdTransferIds.push(manualAckTxId);
    const manualKeys = await deriveTransferKeys(
      webcrypto.getRandomValues(new Uint8Array(32)),
      manualAckTxId,
    );
    assert.equal(
      (
        await fetch(manualAckTxInit.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: await encryptAesGcm(
            manualKeys.payloadKey,
            textEncoder.encode("hello"),
            buildChunkAad(manualAckTxId, 0, true),
          ),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await m9SenderJar.req(`/api/transfers/${manualAckTxId}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            encrypted_metadata: b64uEncode(
              await encryptAesGcm(
                manualKeys.metadataKey,
                textEncoder.encode(
                  JSON.stringify({
                    version: 1,
                    kind: "secret",
                    mimeType: "text/plain",
                    originalSizeBytes: 5,
                    chunkCount: 1,
                    chunkSizeBytes: 5 * 1024 * 1024,
                  }),
                ),
                textEncoder.encode(manualAckTxId),
              ),
            ),
          }),
        })
      ).status,
      200,
    );
    const manualReveal = await new ClientJar("198.51.100.198").req(
      `/api/transfers/${manualAckTxId}/reveal`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    );
    assert.equal(manualReveal.status, 200);
    assert.equal(
      (
        await m9SenderJar.req(`/api/transfers/${manualAckTxId}/burn`, {
          method: "POST",
        })
      ).status,
      200,
    );
    const postManualBurnAck = await new ClientJar("198.51.100.199").req(
      `/api/transfers/${manualAckTxId}/ack`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ack_token: manualReveal.json.ack_token,
          ephemeral_public_key: b64uEncode(ackSealed.ephemeralPublicKey),
          encrypted_ack: b64uEncode(ackSealed.wrappedMtk),
        }),
      },
    );
    assert.equal(postManualBurnAck.status, 410);

    // 18c. Zero-Knowledge Structured Dropbox Intake
    const intakeSchemaDef = [
      { key: "company_name", label: "Company Name", kind: "text", required: true },
      { key: "reference_note", label: "Reference Note", kind: "textarea", required: false },
    ];
    const intakeBoxRes = await m9SenderJar.req("/api/dropboxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "M9 Structured Intake Box",
        max_size_bytes: 10 * 1024 * 1024,
        max_submissions: 5,
        ttl_seconds: 86400,
        intake_schema: intakeSchemaDef,
      }),
    });
    assert.equal(intakeBoxRes.status, 201);
    const intakeBoxId = intakeBoxRes.json.dropbox.id;
    createdDropboxIds.push(intakeBoxId);
    assert.deepEqual(intakeBoxRes.json.dropbox.intakeSchema, intakeSchemaDef);

    const publicIntakeRes = await new ClientJar("198.51.100.200").req(
      `/api/dropboxes/${intakeBoxId}/public`,
    );
    assert.equal(publicIntakeRes.status, 200);
    assert.deepEqual(publicIntakeRes.json.intake_schema, intakeSchemaDef);

    const anonUploaderJar = new ClientJar("198.51.100.201");
    const boxInitRes = await anonUploaderJar.req(
      `/api/dropboxes/${intakeBoxId}/init`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("dropbox_init", anonUploaderJar.forwardedIp)),
        },
        body: JSON.stringify({ chunk_count: 1, total_size_bytes: 12 }),
      },
    );
    assert.equal(boxInitRes.status, 201);
    const boxTxId = boxInitRes.json.transfer_uuid;
    createdTransferIds.push(boxTxId);

    const boxMtk = webcrypto.getRandomValues(new Uint8Array(32));
    const boxKeys = await deriveTransferKeys(boxMtk, boxTxId);
    const boxWrap = await wrapMtkForRecipient(
      boxMtk,
      b64uDecode(publicIntakeRes.json.owner_public_key),
      boxTxId,
    );
    const secretAnswer1 = "SecretCorpHoldings99";
    const secretAnswer2 = "UltraPrivateProjectCode77";
    const boxMetaObj = {
      version: 1,
      kind: "file",
      filename: "deliverable.txt",
      mimeType: "text/plain",
      originalSizeBytes: 12,
      chunkCount: 1,
      chunkSizeBytes: 5 * 1024 * 1024,
      intakeResponses: [
        { key: "company_name", label: "Company Name", value: secretAnswer1 },
        { key: "reference_note", label: "Reference Note", value: secretAnswer2 },
      ],
    };
    assert.equal(
      (
        await fetch(boxInitRes.json.upload_urls[0], {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: await encryptAesGcm(
            boxKeys.payloadKey,
            textEncoder.encode("intake-bytes"),
            buildChunkAad(boxTxId, 0, true),
          ),
        })
      ).status,
      200,
    );
    const boxCompRes = await anonUploaderJar.req(
      `/api/dropboxes/${intakeBoxId}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transfer_uuid: boxTxId,
          ephemeral_public_key: b64uEncode(boxWrap.ephemeralPublicKey),
          wrapped_mtk: b64uEncode(boxWrap.wrappedMtk),
          encrypted_metadata: b64uEncode(
            await encryptAesGcm(
              boxKeys.metadataKey,
              textEncoder.encode(JSON.stringify(boxMetaObj)),
              textEncoder.encode(boxTxId),
            ),
          ),
        }),
      },
    );
    assert.equal(boxCompRes.status, 200);

    // Verify plaintext intake answers do NOT appear anywhere in Postgres transfers row
    const dbBoxTxRes = await pool.query(
      `SELECT id, encrypted_metadata, encrypted_sender_label
       FROM transfers
       WHERE id = $1`,
      [boxTxId],
    );
    const rawHexMeta = Buffer.from(dbBoxTxRes.rows[0].encrypted_metadata).toString("utf8");
    assert.equal(rawHexMeta.includes(secretAnswer1), false);
    assert.equal(rawHexMeta.includes(secretAnswer2), false);

    // Decrypt inbound dropbox metadata with sender private key & verify intakeResponses recover cleanly
    const m9DecInboundRes = await m9SenderJar.req(
      `/api/transfers/${boxTxId}/decrypt-inbound`,
      { method: "POST" },
    );
    assert.equal(m9DecInboundRes.status, 200);
    const m9RecMtk = await unwrapMtkForRecipient(
      b64uDecode(m9DecInboundRes.json.wrapped_mtk),
      b64uDecode(m9DecInboundRes.json.ephemeral_public_key),
      m9SenderPriv,
      boxTxId,
    );
    const m9RecTxKeys = await deriveTransferKeys(m9RecMtk, boxTxId);
    const m9RecMeta = JSON.parse(
      textDecoder.decode(
        await decryptAesGcm(
          m9RecTxKeys.metadataKey,
          b64uDecode(m9DecInboundRes.json.encrypted_metadata),
          textEncoder.encode(boxTxId),
        ),
      ),
    );
    assert.deepEqual(m9RecMeta.intakeResponses, boxMetaObj.intakeResponses);

    console.log(
      "[18/29] Advanced workflows (max_downloads race, available_at embargo, structured dropbox intake & X25519 recipient ack) passed",
    );

    // =========================================================================
    // 19. M10 Deep Crypto Capstone: M-of-N Shamir Quorum, Key Rotation & BYOS S3
    // =========================================================================
    let e2eQuorumDropboxId = null;
    {
      const gfAdd = (a, b) => (a ^ b) & 0xff;
      const gfMul = (a, b) => {
        let x = a & 0xff;
        let y = b & 0xff;
        let p = 0;
        for (let bit = 0; bit < 8; bit++) {
          p ^= x & -(y & 1);
          x = ((x << 1) ^ (0x1b & -((x >> 7) & 1))) & 0xff;
          y >>= 1;
        }
        return p & 0xff;
      };
      const gfInv = (a) => {
        let res = 1;
        let cur = a & 0xff;
        let exp = 254;
        while (exp > 0) {
          if (exp & 1) res = gfMul(res, cur);
          cur = gfMul(cur, cur);
          exp >>>= 1;
        }
        return res & 0xff;
      };
      const gfDiv = (num, den) => gfMul(num, gfInv(den));
      const splitShamir = (secretBytes, threshold, totalShares) => {
        const degCount = threshold - 1;
        const coeffs = webcrypto.getRandomValues(
          new Uint8Array(secretBytes.byteLength * degCount),
        );
        const shares = Array.from(
          { length: totalShares },
          (_, i) => ({
            index: i + 1,
            data: new Uint8Array(secretBytes.byteLength),
          }),
        );
        for (let bi = 0; bi < secretBytes.byteLength; bi++) {
          const a0 = secretBytes[bi] & 0xff;
          const base = bi * degCount;
          for (let s = 0; s < totalShares; s++) {
            const x = s + 1;
            let y = 0;
            for (let d = degCount - 1; d >= 0; d--) {
              y = gfAdd(gfMul(y, x), coeffs[base + d] & 0xff);
            }
            shares[s].data[bi] = gfAdd(gfMul(y, x), a0);
          }
        }
        return shares;
      };
      const combineShamir = (shares) => {
        const len = shares[0].data.byteLength;
        const out = new Uint8Array(len);
        for (let bi = 0; bi < len; bi++) {
          let sum = 0;
          for (let i = 0; i < shares.length; i++) {
            const xi = shares[i].index;
            let num = 1;
            let den = 1;
            for (let j = 0; j < shares.length; j++) {
              if (i === j) continue;
              const xj = shares[j].index;
              num = gfMul(num, xj);
              den = gfMul(den, gfAdd(xi, xj));
            }
            sum = gfAdd(sum, gfMul(shares[i].data[bi], gfDiv(num, den)));
          }
          out[bi] = sum;
        }
        return out;
      };
      const packShare = (share) => {
        const out = new Uint8Array(1 + share.data.byteLength);
        out[0] = share.index & 0xff;
        out.set(share.data, 1);
        return out;
      };
      const unpackShare = (buf) => ({
        index: buf[0],
        data: new Uint8Array(buf.subarray(1)),
      });

      const registerM10User = async (label, ip) => {
        const email = `m10-${label}-${Date.now()}@example.com`;
        const password = `M10Capstone$${label}2026!`;
        const bundle = await createAccountBundle(email, password);
        const jar = new ClientJar(ip);
        const res = await jar.req("/api/auth/signup", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await solvePowHeaders("auth_signup", jar.forwardedIp)),
          },
          body: JSON.stringify({
            email: bundle.email,
            kdf_salt: b64uEncode(bundle.kdfSalt),
            auth_verifier: b64uEncode(bundle.authVerifier),
            public_key: b64uEncode(bundle.publicKey),
            encrypted_private_key: b64uEncode(bundle.encryptedPrivateKey),
            recovery_encrypted_private_key: b64uEncode(
              bundle.recoveryEncryptedPrivateKey,
            ),
            tos_accepted: true,
          }),
        });
        assert.equal(res.status, 201, `M10 signup failed: ${res.text}`);
        bundle.id = res.json.user.id;
        createdUserIds.push(bundle.id);
        const privKey = await unwrapPrivateKeyWithKek(
          password,
          b64uEncode(bundle.kdfSalt),
          b64uEncode(bundle.encryptedPrivateKey),
        );
        return { jar, bundle, password, privKey };
      };

      const m10Alice = await registerM10User("alice", "198.51.100.201");
      const m10Bob = await registerM10User("bob", "198.51.100.202");
      const m10Carol = await registerM10User("carol", "198.51.100.203");

      // Upgrade Alice to Team & create org with 3 active members
      const switchRes = await m10Alice.jar.req("/api/billing/dev-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier: "team" }),
      });
      assert.equal(switchRes.status, 200);

      const m10OrgRes = await m10Alice.jar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "M10 Quorum & BYOS Org" }),
      });
      assert.equal(m10OrgRes.status, 201);
      const m10OrgId = m10OrgRes.json.organization.id;
      createdOrgIds.push(m10OrgId);

      const inviteAndAccept = async (memberUser) => {
        const inv = await m10Alice.jar.req(`/api/orgs/${m10OrgId}/members`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: memberUser.bundle.email, role: "member" }),
        });
        assert.equal(inv.status, 201);
        const memberId = inv.json.member.id;
        const acc = await memberUser.jar.req(
          `/api/orgs/${m10OrgId}/members/${memberId}/accept`,
          { method: "POST" },
        );
        assert.equal(acc.status, 200);
        return memberId;
      };
      const m10BobMemberId = await inviteAndAccept(m10Bob);
      await inviteAndAccept(m10Carol);

      // 19a. 2-of-3 Shamir Quorum Dropbox + Member Revocation Safety
      const qBoxRes = await m10Alice.jar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "M10 2-of-3 Quorum Drop",
          organization_id: m10OrgId,
          quorum_threshold: 2,
          max_size_bytes: 10 * 1024 * 1024,
          max_submissions: 5,
          ttl_seconds: 86400,
        }),
      });
      assert.equal(qBoxRes.status, 201, `Create quorum box failed: ${qBoxRes.text}`);
      assert.equal(qBoxRes.json.dropbox.quorumThreshold, 2);
      const qBoxId = qBoxRes.json.dropbox.id;
      e2eQuorumDropboxId = qBoxId;
      createdDropboxIds.push(qBoxId);

      const qPubRes = await fetch(`${BASE_URL}/api/dropboxes/${qBoxId}/public`);
      assert.equal(qPubRes.status, 200);
      const qPubJson = await qPubRes.json();
      assert.equal(qPubJson.quorum_threshold, 2);
      assert.equal(qPubJson.recipients.length, 3);

      const qPlain = textEncoder.encode("quorum-secret-payload-2-of-3");
      const qInitRes = await new ClientJar("198.51.100.204").req(
        `/api/dropboxes/${qBoxId}/init`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await solvePowHeaders("dropbox_init", "198.51.100.204")),
          },
          body: JSON.stringify({
            chunk_count: 1,
            total_size_bytes: qPlain.byteLength,
            ttl_seconds: 3600,
          }),
        },
      );
      assert.equal(qInitRes.status, 201);
      assert.equal(qInitRes.json.quorum_threshold, 2);
      const qTxId = qInitRes.json.transfer_uuid;
      createdTransferIds.push(qTxId);

      const qMtk = webcrypto.getRandomValues(new Uint8Array(32));
      const qShares = splitShamir(qMtk, 2, qInitRes.json.recipients.length);
      const qKeys = await deriveTransferKeys(qMtk, qTxId);

      assert.equal(
        (
          await fetch(qInitRes.json.upload_urls[0], {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: await encryptAesGcm(
              qKeys.payloadKey,
              qPlain,
              buildChunkAad(qTxId, 0, true),
            ),
          })
        ).status,
        200,
      );

      const qEnvelopes = [];
      for (let i = 0; i < qInitRes.json.recipients.length; i++) {
        const rec = qInitRes.json.recipients[i];
        const share = qShares[i];
        const wrappedShare = await wrapMtkWithInfo(
          packShare(share),
          b64uDecode(rec.public_key),
          qTxId,
          "gateward-v1-quorum-share-wrap",
          `${qTxId}:${rec.user_id}:${share.index}`,
        );
        qEnvelopes.push({
          user_id: rec.user_id,
          share_index: share.index,
          recipient_key_version: rec.key_version,
          ephemeral_public_key: b64uEncode(wrappedShare.ephemeralPublicKey),
          wrapped_mtk: b64uEncode(wrappedShare.wrappedMtk),
        });
      }

      const qMetaObj = {
        version: 1,
        kind: "file",
        filename: "quorum-evidence.txt",
        mimeType: "text/plain",
        originalSizeBytes: qPlain.byteLength,
        chunkCount: 1,
        chunkSizeBytes: 5 * 1024 * 1024,
      };
      const qCompRes = await new ClientJar("198.51.100.205").req(
        `/api/dropboxes/${qBoxId}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transfer_uuid: qTxId,
            recipient_envelopes: qEnvelopes,
            encrypted_metadata: b64uEncode(
              await encryptAesGcm(
                qKeys.metadataKey,
                textEncoder.encode(JSON.stringify(qMetaObj)),
                textEncoder.encode(qTxId),
              ),
            ),
          }),
        },
      );
      assert.equal(qCompRes.status, 200, `Quorum complete failed: ${qCompRes.text}`);

      // Single-member direct decrypt must fail with 403 QUORUM_REQUIRED
      const blockedSingleDecrypt = await m10Alice.jar.req(
        `/api/transfers/${qTxId}/decrypt-inbound`,
        { method: "POST" },
      );
      assert.equal(blockedSingleDecrypt.status, 403);
      assert.equal(blockedSingleDecrypt.json.code, "QUORUM_REQUIRED");

      // Alice starts ceremony
      const cerKp = await subtle.generateKey({ name: "X25519" }, true, [
        "deriveBits",
      ]);
      const cerPub = new Uint8Array(await subtle.exportKey("raw", cerKp.publicKey));
      const cerPriv = new Uint8Array(
        await subtle.exportKey("pkcs8", cerKp.privateKey),
      );
      const cerStartRes = await m10Alice.jar.req(
        `/api/transfers/${qTxId}/quorum/ceremonies`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ceremony_public_key: b64uEncode(cerPub) }),
        },
      );
      assert.equal(cerStartRes.status, 201);
      const ceremonyId = cerStartRes.json.ceremony.id;

      // Finalize alone fails with 409 QUORUM_THRESHOLD_NOT_MET
      const finAloneRes = await m10Alice.jar.req(
        `/api/transfers/${qTxId}/quorum/ceremonies/${ceremonyId}/finalize`,
        { method: "POST" },
      );
      assert.equal(finAloneRes.status, 409);
      assert.equal(finAloneRes.json.code, "QUORUM_THRESHOLD_NOT_MET");

      // Bob approves share -> Alice revokes Bob -> finalize MUST STILL return 409!
      const bobCerGet = await m10Bob.jar.req(
        `/api/transfers/${qTxId}/quorum/ceremonies`,
      );
      assert.equal(bobCerGet.status, 200);
      const bobPackedShare = await unwrapMtkWithInfo(
        b64uDecode(bobCerGet.json.my_envelope.wrapped_share),
        b64uDecode(bobCerGet.json.my_envelope.ephemeral_public_key),
        m10Bob.privKey,
        qTxId,
        "gateward-v1-quorum-share-wrap",
        `${qTxId}:${m10Bob.bundle.id}:${bobCerGet.json.my_envelope.share_index}`,
      );
      const bobRewrap = await wrapMtkWithInfo(
        bobPackedShare,
        cerPub,
        qTxId,
        "gateward-v1-quorum-ceremony-rewrap",
        `${qTxId}:${ceremonyId}:${m10Bob.bundle.id}`,
      );
      const bobAppRes = await m10Bob.jar.req(
        `/api/transfers/${qTxId}/quorum/ceremonies/${ceremonyId}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ephemeral_public_key: b64uEncode(bobRewrap.ephemeralPublicKey),
            rewrapped_share: b64uEncode(bobRewrap.wrappedMtk),
          }),
        },
      );
      assert.equal(bobAppRes.status, 200);

      // Revoke Bob immediately invalidates his pending approval
      const revokeM10BobRes = await m10Alice.jar.req(
        `/api/orgs/${m10OrgId}/members/${m10BobMemberId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "revoked" }),
        },
      );
      assert.equal(revokeM10BobRes.status, 200);

      const finAfterRevoke = await m10Alice.jar.req(
        `/api/transfers/${qTxId}/quorum/ceremonies/${ceremonyId}/finalize`,
        { method: "POST" },
      );
      assert.equal(finAfterRevoke.status, 409);
      assert.equal(finAfterRevoke.json.code, "QUORUM_THRESHOLD_NOT_MET");

      // Carol approves -> Alice finalizes -> GF(256) reconstruction & decryption succeed
      const carolCerGet = await m10Carol.jar.req(
        `/api/transfers/${qTxId}/quorum/ceremonies`,
      );
      assert.equal(carolCerGet.status, 200);
      const carolPackedShare = await unwrapMtkWithInfo(
        b64uDecode(carolCerGet.json.my_envelope.wrapped_share),
        b64uDecode(carolCerGet.json.my_envelope.ephemeral_public_key),
        m10Carol.privKey,
        qTxId,
        "gateward-v1-quorum-share-wrap",
        `${qTxId}:${m10Carol.bundle.id}:${carolCerGet.json.my_envelope.share_index}`,
      );
      const carolRewrap = await wrapMtkWithInfo(
        carolPackedShare,
        cerPub,
        qTxId,
        "gateward-v1-quorum-ceremony-rewrap",
        `${qTxId}:${ceremonyId}:${m10Carol.bundle.id}`,
      );
      const carolAppRes = await m10Carol.jar.req(
        `/api/transfers/${qTxId}/quorum/ceremonies/${ceremonyId}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ephemeral_public_key: b64uEncode(carolRewrap.ephemeralPublicKey),
            rewrapped_share: b64uEncode(carolRewrap.wrappedMtk),
          }),
        },
      );
      assert.equal(carolAppRes.status, 200);

      const finOkRes = await m10Alice.jar.req(
        `/api/transfers/${qTxId}/quorum/ceremonies/${ceremonyId}/finalize`,
        { method: "POST" },
      );
      assert.equal(finOkRes.status, 200, `Quorum finalize failed: ${finOkRes.text}`);
      assert.equal(finOkRes.json.approvals.length, 1);
      assert.equal(finOkRes.json.approvals[0].approver_user_id, m10Carol.bundle.id);

      const aliceOwnShare = unpackShare(
        await unwrapMtkWithInfo(
          b64uDecode(finOkRes.json.initiator_envelope.wrapped_share),
          b64uDecode(finOkRes.json.initiator_envelope.ephemeral_public_key),
          m10Alice.privKey,
          qTxId,
          "gateward-v1-quorum-share-wrap",
          `${qTxId}:${m10Alice.bundle.id}:${finOkRes.json.initiator_envelope.share_index}`,
        ),
      );
      const peerShareFromCeremony = unpackShare(
        await unwrapMtkWithInfo(
          b64uDecode(finOkRes.json.approvals[0].rewrapped_share),
          b64uDecode(finOkRes.json.approvals[0].ephemeral_public_key),
          cerPriv,
          qTxId,
          "gateward-v1-quorum-ceremony-rewrap",
          `${qTxId}:${ceremonyId}:${finOkRes.json.approvals[0].approver_user_id}`,
        ),
      );
      const recQMtk = combineShamir([aliceOwnShare, peerShareFromCeremony]);
      assert.deepEqual(recQMtk, qMtk);
      const recQKeys = await deriveTransferKeys(recQMtk, qTxId);
      const qChunkCt = new Uint8Array(
        await (await fetch(finOkRes.json.download_urls[0])).arrayBuffer(),
      );
      const qDecrypted = await decryptAesGcm(
        recQKeys.payloadKey,
        qChunkCt,
        buildChunkAad(qTxId, 0, true),
      );
      assert.deepEqual(qDecrypted, qPlain);

      const govQuorumDb = await pool.query(
        `SELECT event_type FROM governance_audit_events WHERE scope_id = $1 AND event_type = 'quorum.approved'`,
        [m10OrgId],
      );
      assert.ok(govQuorumDb.rowCount >= 1);

      // 19b. Versioned X25519 Identity Key Rotation + Multi-Version Password Change
      const rotBoxRes = await m10Carol.jar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Carol Key-Rotation Test Box",
          max_size_bytes: 5 * 1024 * 1024,
          max_submissions: 5,
          ttl_seconds: 86400,
        }),
      });
      assert.equal(rotBoxRes.status, 201);
      const rotBoxId = rotBoxRes.json.dropbox.id;
      createdDropboxIds.push(rotBoxId);

      const submitPersonalDrop = async (label) => {
        const plain = textEncoder.encode(`carol-drop-${label}`);
        const init = await new ClientJar("198.51.100.206").req(
          `/api/dropboxes/${rotBoxId}/init`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(await solvePowHeaders("dropbox_init", "198.51.100.206")),
            },
            body: JSON.stringify({
              chunk_count: 1,
              total_size_bytes: plain.byteLength,
              ttl_seconds: 3600,
            }),
          },
        );
        assert.equal(init.status, 201);
        const txId = init.json.transfer_uuid;
        createdTransferIds.push(txId);
        const pubInfo = await (
          await fetch(`${BASE_URL}/api/dropboxes/${rotBoxId}/public`)
        ).json();
        const mtk = webcrypto.getRandomValues(new Uint8Array(32));
        const keys = await deriveTransferKeys(mtk, txId);
        const wrap = await wrapMtkForRecipient(
          mtk,
          b64uDecode(pubInfo.owner_public_key),
          txId,
        );
        assert.equal(
          (
            await fetch(init.json.upload_urls[0], {
              method: "PUT",
              headers: { "Content-Type": "application/octet-stream" },
              body: await encryptAesGcm(
                keys.payloadKey,
                plain,
                buildChunkAad(txId, 0, true),
              ),
            })
          ).status,
          200,
        );
        const comp = await new ClientJar("198.51.100.207").req(
          `/api/dropboxes/${rotBoxId}/complete`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              transfer_uuid: txId,
              ephemeral_public_key: b64uEncode(wrap.ephemeralPublicKey),
              wrapped_mtk: b64uEncode(wrap.wrappedMtk),
              recipient_key_version: pubInfo.owner_key_version,
              encrypted_metadata: b64uEncode(
                await encryptAesGcm(
                  keys.metadataKey,
                  textEncoder.encode(
                    JSON.stringify({
                      version: 1,
                      kind: "file",
                      filename: `${label}.txt`,
                      mimeType: "text/plain",
                      originalSizeBytes: plain.byteLength,
                      chunkCount: 1,
                      chunkSizeBytes: 5 * 1024 * 1024,
                    }),
                  ),
                  textEncoder.encode(txId),
                ),
              ),
            }),
          },
        );
        assert.equal(comp.status, 200);
        return { txId, plain, expectedVersion: pubInfo.owner_key_version };
      };

      const dropV1 = await submitPersonalDrop("v1");
      assert.equal(dropV1.expectedVersion, 1);

      // Carol rotates her X25519 identity key (v1 -> v2)
      const carolOldSplit = await deriveSplitPasswordKeys(
        m10Carol.password,
        m10Carol.bundle.kdfSalt,
      );
      const carolV2Kp = await subtle.generateKey({ name: "X25519" }, true, [
        "deriveBits",
      ]);
      const carolV2Pub = new Uint8Array(
        await subtle.exportKey("raw", carolV2Kp.publicKey),
      );
      const carolV2Priv = new Uint8Array(
        await subtle.exportKey("pkcs8", carolV2Kp.privateKey),
      );
      const wrappedCarolV2 = await encryptAesGcm(
        carolOldSplit.kek,
        carolV2Priv,
        textEncoder.encode("gateward-v1-account-privkey-kek"),
      );
      const rotRes = await m10Carol.jar.req("/api/auth/keys/rotate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          public_key: b64uEncode(carolV2Pub),
          encrypted_private_key: b64uEncode(wrappedCarolV2),
        }),
      });
      assert.equal(rotRes.status, 200);
      assert.equal(rotRes.json.version, 2);

      const keysListRes = await m10Carol.jar.req("/api/auth/keys");
      assert.equal(keysListRes.status, 200);
      assert.equal(keysListRes.json.active_version, 2);
      assert.equal(keysListRes.json.keys.length, 2);
      assert.equal(
        keysListRes.json.keys.find((k) => k.version === 1).status,
        "decrypt_only",
      );

      const dropV2 = await submitPersonalDrop("v2");
      assert.equal(dropV2.expectedVersion, 2);

      // Password change atomically re-wraps BOTH v1 and v2 keys
      const carolLabelsRes = await m10Carol.jar.req("/api/auth/password/labels");
      assert.equal(carolLabelsRes.status, 200);
      assert.equal(carolLabelsRes.json.user_keys.length, 2);

      const newCarolPass = "M10CarolRotatedPass!2026";
      const newCarolSalt = webcrypto.getRandomValues(new Uint8Array(16));
      const carolNewSplit = await deriveSplitPasswordKeys(
        newCarolPass,
        newCarolSalt,
      );
      const rewrappedUserKeys = [];
      let newPrimaryEncPrivB64 = "";
      for (const uk of carolLabelsRes.json.user_keys) {
        const plainPriv = await unwrapPrivateKeyWithKek(
          m10Carol.password,
          carolLabelsRes.json.kdf_salt,
          uk.encrypted_private_key,
        );
        const rewrapped = b64uEncode(
          await encryptAesGcm(
            carolNewSplit.kek,
            plainPriv,
            textEncoder.encode("gateward-v1-account-privkey-kek"),
          ),
        );
        rewrappedUserKeys.push({ version: uk.version, encrypted_private_key: rewrapped });
        if (uk.status === "active") newPrimaryEncPrivB64 = rewrapped;
      }

      const pwdChangeRes = await m10Carol.jar.req("/api/auth/password/change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_auth_verifier: b64uEncode(carolOldSplit.authVerifier),
          new_kdf_salt: b64uEncode(newCarolSalt),
          new_auth_verifier: b64uEncode(carolNewSplit.authVerifier),
          new_encrypted_private_key: newPrimaryEncPrivB64,
          rewrapped_labels: [],
          rewrapped_user_keys: rewrappedUserKeys,
        }),
      });
      assert.equal(pwdChangeRes.status, 200);

      // Reload keys under new password and decrypt BOTH v1 and v2 drops
      const keysAfterPwd = await m10Carol.jar.req("/api/auth/keys");
      assert.equal(keysAfterPwd.status, 200);
      const carolUnwrappedByVersion = new Map();
      for (const uk of keysAfterPwd.json.keys) {
        carolUnwrappedByVersion.set(
          uk.version,
          await unwrapPrivateKeyWithKek(
            newCarolPass,
            keysAfterPwd.json.kdf_salt,
            uk.encrypted_private_key,
          ),
        );
      }

      for (const dropItem of [dropV1, dropV2]) {
        const decRes = await m10Carol.jar.req(
          `/api/transfers/${dropItem.txId}/decrypt-inbound`,
          { method: "POST" },
        );
        assert.equal(decRes.status, 200);
        assert.equal(decRes.json.recipient_key_version, dropItem.expectedVersion);
        const decPriv = carolUnwrappedByVersion.get(
          decRes.json.recipient_key_version,
        );
        const decMtk = await unwrapMtkForRecipient(
          b64uDecode(decRes.json.wrapped_mtk),
          b64uDecode(decRes.json.ephemeral_public_key),
          decPriv,
          dropItem.txId,
        );
        const decKeys = await deriveTransferKeys(decMtk, dropItem.txId);
        const ct = new Uint8Array(
          await (await fetch(decRes.json.download_urls[0])).arrayBuffer(),
        );
        const pt = await decryptAesGcm(
          decKeys.payloadKey,
          ct,
          buildChunkAad(dropItem.txId, 0, true),
        );
        assert.deepEqual(pt, dropItem.plain);
      }

      // 19c. Envelope-Encrypted BYOS S3/R2 Storage (Dedicated MinIO Bucket + Purge)
      const byosBucket = `gateward-byos-e2e-${Date.now()}`;
      await s3.send(new CreateBucketCommand({ Bucket: byosBucket }));
      try {
        // SSRF check: metadata IP must be blocked (400)
        const ssrfBad = await m10Alice.jar.req(
          `/api/orgs/${m10OrgId}/storage`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              endpoint: "http://169.254.169.254",
              region: "us-east-1",
              bucket: byosBucket,
              force_path_style: true,
              access_key_id: S3_ACCESS_KEY_ID,
              secret_access_key: S3_SECRET_ACCESS_KEY,
              enabled: true,
            }),
          },
        );
        assert.equal(ssrfBad.status, 400);

        // Save valid MinIO BYOS bucket config (127.0.0.1 loopback enabled for E2E)
        const byosSaveRes = await m10Alice.jar.req(
          `/api/orgs/${m10OrgId}/storage`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              endpoint: "http://127.0.0.1:9000",
              region: "us-east-1",
              bucket: byosBucket,
              force_path_style: true,
              access_key_id: S3_ACCESS_KEY_ID,
              secret_access_key: S3_SECRET_ACCESS_KEY,
              enabled: true,
            }),
          },
        );
        assert.equal(byosSaveRes.status, 200);
        assert.ok(byosSaveRes.json.config.accessKeyIdPreview.startsWith("****"));

        const byosTestRes = await m10Alice.jar.req(
          `/api/orgs/${m10OrgId}/storage/test`,
          { method: "POST" },
        );
        assert.equal(byosTestRes.status, 200);
        assert.equal(byosTestRes.json.ok, true);

        // Create team dropbox -> upload goes ONLY to byosBucket, NOT default S3_BUCKET
        const byosBoxRes = await m10Alice.jar.req("/api/dropboxes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: "BYOS Storage Bucket Dropbox",
            organization_id: m10OrgId,
            max_size_bytes: 10 * 1024 * 1024,
            max_submissions: 5,
            ttl_seconds: 86400,
          }),
        });
        assert.equal(byosBoxRes.status, 201);
        const byosBoxId = byosBoxRes.json.dropbox.id;
        createdDropboxIds.push(byosBoxId);

        const byosPlain = textEncoder.encode("byos-dedicated-bucket-payload");
        const byosInit = await new ClientJar("198.51.100.208").req(
          `/api/dropboxes/${byosBoxId}/init`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(await solvePowHeaders("dropbox_init", "198.51.100.208")),
            },
            body: JSON.stringify({
              chunk_count: 1,
              total_size_bytes: byosPlain.byteLength,
              ttl_seconds: 3600,
            }),
          },
        );
        assert.equal(byosInit.status, 201);
        const byosTxId = byosInit.json.transfer_uuid;
        createdTransferIds.push(byosTxId);

        const byosMtk = webcrypto.getRandomValues(new Uint8Array(32));
        const byosKeys = await deriveTransferKeys(byosMtk, byosTxId);
        assert.equal(
          (
            await fetch(byosInit.json.upload_urls[0], {
              method: "PUT",
              headers: { "Content-Type": "application/octet-stream" },
              body: await encryptAesGcm(
                byosKeys.payloadKey,
                byosPlain,
                buildChunkAad(byosTxId, 0, true),
              ),
            })
          ).status,
          200,
        );
        const byosEnvelopes = [];
        for (const rec of byosInit.json.recipients) {
          const w = await wrapMtkForMember(
            byosMtk,
            b64uDecode(rec.public_key),
            byosTxId,
            rec.user_id,
          );
          byosEnvelopes.push({
            user_id: rec.user_id,
            recipient_key_version: rec.key_version,
            ephemeral_public_key: b64uEncode(w.ephemeralPublicKey),
            wrapped_mtk: b64uEncode(w.wrappedMtk),
          });
        }
        const byosCompRes = await new ClientJar("198.51.100.209").req(
          `/api/dropboxes/${byosBoxId}/complete`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              transfer_uuid: byosTxId,
              recipient_envelopes: byosEnvelopes,
              encrypted_metadata: b64uEncode(
                await encryptAesGcm(
                  byosKeys.metadataKey,
                  textEncoder.encode(
                    JSON.stringify({
                      version: 1,
                      kind: "file",
                      filename: "byos.bin",
                      mimeType: "application/octet-stream",
                      originalSizeBytes: byosPlain.byteLength,
                      chunkCount: 1,
                      chunkSizeBytes: 5 * 1024 * 1024,
                    }),
                  ),
                  textEncoder.encode(byosTxId),
                ),
              ),
            }),
          },
        );
        assert.equal(byosCompRes.status, 200);

        // Verify chunk exists in BYOS bucket and NOT in default S3_BUCKET
        await s3.send(
          new HeadObjectCommand({
            Bucket: byosBucket,
            Key: `transfers/${byosTxId}/chunk-0`,
          }),
        );
        let inDefaultBucket = true;
        try {
          await s3.send(
            new HeadObjectCommand({
              Bucket: S3_BUCKET,
              Key: `transfers/${byosTxId}/chunk-0`,
            }),
          );
        } catch {
          inDefaultBucket = false;
        }
        assert.equal(inDefaultBucket, false);

        // Cannot delete active BYOS config while unpurged transfer exists (409)
        const delBlocked = await m10Alice.jar.req(
          `/api/orgs/${m10OrgId}/storage`,
          { method: "DELETE" },
        );
        assert.equal(delBlocked.status, 409);
        assert.equal(delBlocked.json.code, "BYOS_ACTIVE_TRANSFERS_EXIST");

        // Burn transfer -> verifies object purged from BYOS bucket -> config delete succeeds
        const burnByosRes = await m10Alice.jar.req(
          `/api/transfers/${byosTxId}/burn`,
          { method: "POST" },
        );
        assert.equal(burnByosRes.status, 200);

        let stillInByos = true;
        try {
          await s3.send(
            new HeadObjectCommand({
              Bucket: byosBucket,
              Key: `transfers/${byosTxId}/chunk-0`,
            }),
          );
        } catch {
          stillInByos = false;
        }
        assert.equal(stillInByos, false);

        const delOk = await m10Alice.jar.req(`/api/orgs/${m10OrgId}/storage`, {
          method: "DELETE",
        });
        assert.equal(delOk.status, 200);

        const govByosRes = await pool.query(
          `SELECT event_type
           FROM governance_audit_events
           WHERE scope_id = $1
             AND event_type IN ('storage.updated', 'storage.deleted')`,
          [m10OrgId],
        );
        const govTypes = new Set(govByosRes.rows.map((r) => r.event_type));
        assert.ok(govTypes.has("storage.updated"));
        assert.ok(govTypes.has("storage.deleted"));
      } finally {
        await s3.send(new DeleteBucketCommand({ Bucket: byosBucket })).catch(() => undefined);
      }

      console.log(
        "[19/29] M10 Deep Crypto (2-of-3 Shamir quorum + revocation safety, versioned X25519 key rotation, BYOS S3/R2 isolation & purge) passed",
      );
    }

    // =========================================================================
    // 20. M11 Production Infrastructure: SKIP LOCKED Worker, Stripe Webhooks,
    //     Multi-Tenant Custom Domains & Health/Metrics Observability
    // =========================================================================
    {
      const STRIPE_E2E_SECRET =
        "whsec_e2e_test_stripe_secret_000000000000000000000000";

      // 20a. Readiness health check + Prometheus internal metrics
      const healthRes = await fetch(`${BASE_URL}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = await healthRes.json();
      assert.equal(healthJson.status, "ok");
      assert.equal(healthJson.checks.db, "ok");
      assert.equal(healthJson.checks.storage, "ok");
      assert.equal(typeof healthJson.uptime_seconds, "number");

      const metricsUnauth = await fetch(`${BASE_URL}/api/internal/metrics`);
      assert.equal(metricsUnauth.status, 401);

      const metricsAuth = await fetch(`${BASE_URL}/api/internal/metrics`, {
        headers: { Authorization: `Bearer ${CRON_SECRET}` },
      });
      assert.equal(metricsAuth.status, 200);
      assert.ok(
        (metricsAuth.headers.get("content-type") ?? "").includes("text/plain"),
      );
      const metricsText = await metricsAuth.text();
      assert.ok(metricsText.includes('gateward_transfers_total{status="active"}'));
      assert.ok(metricsText.includes('gateward_background_jobs_total{status="pending"}'));
      assert.ok(metricsText.includes("gateward_organizations_total "));

      // Register fresh M11 user
      const m11Email = `m11-infra-${Date.now()}@example.com`;
      const m11Pass = "M11Infra$ecret2026!";
      const m11Bundle = await createAccountBundle(m11Email, m11Pass);
      const m11Jar = new ClientJar("198.51.100.220");
      const m11SignupRes = await m11Jar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", m11Jar.forwardedIp)),
        },
        body: JSON.stringify({
          email: m11Bundle.email,
          kdf_salt: b64uEncode(m11Bundle.kdfSalt),
          auth_verifier: b64uEncode(m11Bundle.authVerifier),
          public_key: b64uEncode(m11Bundle.publicKey),
          encrypted_private_key: b64uEncode(m11Bundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m11Bundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m11SignupRes.status, 201);
      m11Bundle.id = m11SignupRes.json.user.id;
      createdUserIds.push(m11Bundle.id);

      // 20b. Stripe Webhook HMAC-SHA-256 verification, replay idempotency & lifecycle
      const signStripe = async (rawBody, tsSec = Math.floor(Date.now() / 1000)) => {
        const key = await subtle.importKey(
          "raw",
          textEncoder.encode(STRIPE_E2E_SECRET),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        );
        const sigBuf = await subtle.sign(
          "HMAC",
          key,
          textEncoder.encode(`${tsSec}.${rawBody}`),
        );
        const hex = Buffer.from(sigBuf).toString("hex");
        return `t=${tsSec},v1=${hex}`;
      };

      const evtCheckoutId = `evt_e2e_checkout_${Date.now()}`;
      createdStripeEventIds.push(evtCheckoutId);
      const checkoutBody = JSON.stringify({
        id: evtCheckoutId,
        type: "checkout.session.completed",
        data: {
          object: {
            id: `cs_e2e_${Date.now()}`,
            client_reference_id: m11Bundle.id,
            customer: `cus_e2e_${m11Bundle.id.slice(0, 8)}`,
            subscription: `sub_e2e_${m11Bundle.id.slice(0, 8)}`,
            metadata: {
              gateward_user_id: m11Bundle.id,
              target_tier: "pro",
            },
          },
        },
      });

      // Bad signature -> 400
      const badSigRes = await fetch(`${BASE_URL}/api/billing/webhooks/stripe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "stripe-signature": `t=${Math.floor(Date.now() / 1000)},v1=${"a".repeat(64)}`,
        },
        body: checkoutBody,
      });
      assert.equal(badSigRes.status, 400);

      // Stale timestamp (>300s) -> 400
      const staleTs = Math.floor(Date.now() / 1000) - 360;
      const staleSigRes = await fetch(`${BASE_URL}/api/billing/webhooks/stripe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "stripe-signature": await signStripe(checkoutBody, staleTs),
        },
        body: checkoutBody,
      });
      assert.equal(staleSigRes.status, 400);

      // Valid signed checkout.session.completed -> 200 upgrades user to 'pro'
      const validCheckoutSig = await signStripe(checkoutBody);
      const okCheckoutRes = await fetch(`${BASE_URL}/api/billing/webhooks/stripe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "stripe-signature": validCheckoutSig,
        },
        body: checkoutBody,
      });
      assert.equal(okCheckoutRes.status, 200);
      const okCheckoutJson = await okCheckoutRes.json();
      assert.equal(okCheckoutJson.received, true);
      assert.equal(okCheckoutJson.duplicate, false);
      assert.equal(okCheckoutJson.handled, true);

      // Replay same event -> 200 { duplicate: true } without double-logging audit
      const replayRes = await fetch(`${BASE_URL}/api/billing/webhooks/stripe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "stripe-signature": validCheckoutSig,
        },
        body: checkoutBody,
      });
      assert.equal(replayRes.status, 200);
      assert.equal((await replayRes.json()).duplicate, true);

      const statusAfterPro = await m11Jar.req("/api/billing/status");
      assert.equal(statusAfterPro.status, 200);
      assert.equal(statusAfterPro.json.plan_tier, "pro");

      // customer.subscription.deleted -> downgrades user back to 'free'
      const evtDeleteId = `evt_e2e_sub_del_${Date.now()}`;
      createdStripeEventIds.push(evtDeleteId);
      const deleteSubBody = JSON.stringify({
        id: evtDeleteId,
        type: "customer.subscription.deleted",
        data: {
          object: {
            id: `sub_e2e_${m11Bundle.id.slice(0, 8)}`,
            customer: `cus_e2e_${m11Bundle.id.slice(0, 8)}`,
            metadata: { gateward_user_id: m11Bundle.id },
          },
        },
      });
      const delSubRes = await fetch(`${BASE_URL}/api/billing/webhooks/stripe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "stripe-signature": await signStripe(deleteSubBody),
        },
        body: deleteSubBody,
      });
      assert.equal(delSubRes.status, 200);

      const statusAfterFree = await m11Jar.req("/api/billing/status");
      assert.equal(statusAfterFree.status, 200);
      assert.equal(statusAfterFree.json.plan_tier, "free");

      const govBillingDb = await pool.query(
        `SELECT metadata_json
         FROM governance_audit_events
         WHERE scope_id = $1 AND event_type = 'billing.plan_changed'
         ORDER BY seq ASC`,
        [m11Bundle.id],
      );
      assert.equal(govBillingDb.rowCount, 2);
      assert.equal(govBillingDb.rows[0].metadata_json.next_tier, "pro");
      assert.equal(govBillingDb.rows[1].metadata_json.next_tier, "free");

      // 20c. Postgres SKIP LOCKED job runner + dead-letter + retry
      const goodJobInsert = await pool.query(
        `INSERT INTO background_jobs (job_type, payload_json, max_attempts)
         VALUES ('reaper.sweep', '{}'::jsonb, 2)
         RETURNING id`,
      );
      const goodJobId = goodJobInsert.rows[0].id;
      createdJobIds.push(goodJobId);

      // Poison email.send job (max_attempts = 1 + missing body fields -> transitions directly to dead_letter)
      const poisonJobInsert = await pool.query(
        `INSERT INTO background_jobs (job_type, payload_json, max_attempts)
         VALUES (
           'email.send',
           '{"to":"poison-e2e@example.com","subject":"bad"}'::jsonb,
           1
         )
         RETURNING id`,
      );
      const poisonJobId = poisonJobInsert.rows[0].id;
      createdJobIds.push(poisonJobId);

      const runJobsRes = await fetch(`${BASE_URL}/api/internal/jobs/run`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${CRON_SECRET}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ limit: 10, job_types: ["reaper.sweep", "email.send"] }),
      });
      assert.equal(runJobsRes.status, 200);
      const runJobsJson = await runJobsRes.json();
      assert.ok(runJobsJson.completed >= 1);
      assert.ok(runJobsJson.dead_letter >= 1);

      // Verify dead-letter endpoint redacts email.send PII
      const dlRes = await fetch(`${BASE_URL}/api/internal/jobs/dead-letter`, {
        headers: { Authorization: `Bearer ${CRON_SECRET}` },
      });
      assert.equal(dlRes.status, 200);
      const dlJson = await dlRes.json();
      const foundPoison = dlJson.jobs.find((j) => j.id === poisonJobId);
      assert.ok(foundPoison);
      assert.equal(foundPoison.payload.redacted, true);
      assert.equal(foundPoison.payload.to, undefined);

      // Fix payload into valid Mailpit-routable payload OR reaper.sweep & retry cleanly
      await pool.query(
        `UPDATE background_jobs
         SET job_type = 'reaper.sweep', payload_json = '{}'::jsonb
         WHERE id = $1`,
        [poisonJobId],
      );
      const retryRes = await fetch(
        `${BASE_URL}/api/internal/jobs/${poisonJobId}/retry`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${CRON_SECRET}` },
        },
      );
      assert.equal(retryRes.status, 200);

      const runRetryRes = await fetch(`${BASE_URL}/api/internal/jobs/run`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${CRON_SECRET}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ limit: 5, job_types: ["reaper.sweep"] }),
      });
      assert.equal(runRetryRes.status, 200);
      const retriedRow = await pool.query(
        `SELECT status FROM background_jobs WHERE id = $1`,
        [poisonJobId],
      );
      assert.equal(retriedRow.rows[0].status, "completed");

      // 20d. Multi-Tenant Custom Domains + Host header cross-tenant isolation
      assert.equal(
        (
          await m11Jar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );

      const m11OrgRes = await m11Jar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Acme CPA Custom Domain Org" }),
      });
      assert.equal(m11OrgRes.status, 201);
      const m11OrgId = m11OrgRes.json.organization.id;
      createdOrgIds.push(m11OrgId);

      const customHost = `vault-${Date.now()}.acmecpa.example`;
      const addDomRes = await m11Jar.req(`/api/orgs/${m11OrgId}/domains`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostname: customHost }),
      });
      assert.equal(addDomRes.status, 201);
      const domainId = addDomRes.json.domain.id;
      const domainToken = addDomRes.json.domain.verificationToken;
      assert.equal(addDomRes.json.domain.status, "pending");

      const verifyDomRes = await m11Jar.req(
        `/api/orgs/${m11OrgId}/domains/${domainId}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dev_override_txt: domainToken }),
        },
      );
      assert.equal(verifyDomRes.status, 200);
      assert.equal(verifyDomRes.json.domain.status, "verified");

      // Create an org dropbox AND a personal dropbox for cross-tenant isolation check
      const orgBoxRes = await m11Jar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Acme CPA Isolated Vault",
          organization_id: m11OrgId,
          max_size_bytes: 10 * 1024 * 1024,
          ttl_seconds: 86400,
        }),
      });
      assert.equal(orgBoxRes.status, 201);
      const orgBoxId = orgBoxRes.json.dropbox.id;
      createdDropboxIds.push(orgBoxId);

      const personalBoxRes = await m11Jar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Unrelated Personal Dropbox",
          max_size_bytes: 10 * 1024 * 1024,
          ttl_seconds: 86400,
        }),
      });
      assert.equal(personalBoxRes.status, 201);
      const personalBoxId = personalBoxRes.json.dropbox.id;
      createdDropboxIds.push(personalBoxId);

      const httpGetWithHost = (reqPath, hostHeader, extraHeaders = {}) =>
        new Promise((resolve, reject) => {
          const req = http.request(
            {
              hostname: "127.0.0.1",
              port: PORT,
              path: reqPath,
              method: "GET",
              headers: {
                Host: hostHeader,
                ...extraHeaders,
              },
            },
            (res) => {
              const chunks = [];
              res.on("data", (d) => chunks.push(d));
              res.on("end", () =>
                resolve({
                  status: res.statusCode,
                  body: Buffer.concat(chunks).toString("utf8"),
                }),
              );
            },
          );
          req.on("error", reject);
          req.end();
        });

      // Accessing own org's dropbox over customHost succeeds (200)
      const ownHostApi = await httpGetWithHost(
        `/api/dropboxes/${orgBoxId}/public`,
        customHost,
      );
      assert.equal(ownHostApi.status, 200);

      // Accessing personal dropbox over customHost MUST return uniform 410 (tenant isolation)
      const crossHostApi = await httpGetWithHost(
        `/api/dropboxes/${personalBoxId}/public`,
        customHost,
      );
      assert.equal(crossHostApi.status, 410);

      // Accessing /u/[personalBoxId] HTML over customHost shows unavailable screen, not personal title
      const crossHostPage = await httpGetWithHost(`/u/${personalBoxId}`, customHost);
      assert.equal(crossHostPage.status, 200);
      assert.equal(crossHostPage.body.includes("Unrelated Personal Dropbox"), false);

      // Spoofing x-gateward-custom-org-id on primary host is stripped by proxy.ts
      const spoofedPrimary = await httpGetWithHost(
        `/api/dropboxes/${personalBoxId}/public`,
        `127.0.0.1:${PORT}`,
        { "x-gateward-custom-org-id": m11OrgId },
      );
      assert.equal(spoofedPrimary.status, 200);

      // Delete custom domain & verify governance audit chain events
      const delDomRes = await m11Jar.req(
        `/api/orgs/${m11OrgId}/domains/${domainId}`,
        { method: "DELETE" },
      );
      assert.equal(delDomRes.status, 200);

      const govDomainDb = await pool.query(
        `SELECT event_type
         FROM governance_audit_events
         WHERE scope_id = $1
           AND event_type IN ('domain.added', 'domain.verified', 'domain.deleted')`,
        [m11OrgId],
      );
      const domTypes = new Set(govDomainDb.rows.map((r) => r.event_type));
      assert.ok(domTypes.has("domain.added"));
      assert.ok(domTypes.has("domain.verified"));
      assert.ok(domTypes.has("domain.deleted"));

      console.log(
        "[20/29] M11 Production Infra (SKIP LOCKED jobs + dead-letter/retry, Stripe HMAC webhooks + idempotency, custom domain tenant isolation & /health+/metrics) passed",
      );
    }

    // =========================================================================
    // 21. M11.5 Production Hardening: Web Crypto PoW, CLI Parity, Cache & Worker Daemon
    // =========================================================================
    {
      // 21a. PoW Anti-Abuse Enforcement & Replay Protection
      const missingPowSignup = await new ClientJar("198.51.100.230").req(
        "/api/auth/signup",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );
      assert.equal(missingPowSignup.status, 403);
      assert.equal(missingPowSignup.json.code, "POW_REQUIRED");

      const wrongPurposePow = await solvePowHeaders("otp_request", "198.51.100.230");
      const wrongPurposeDropbox = await new ClientJar("198.51.100.231").req(
        `/api/dropboxes/${dropboxId}/init`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...wrongPurposePow,
          },
          body: JSON.stringify({ chunk_count: 1, total_size_bytes: 10 }),
        },
      );
      assert.equal(wrongPurposeDropbox.status, 403);
      assert.equal(wrongPurposeDropbox.json.code, "POW_INVALID");

      const missingPowOtp = await new ClientJar("198.51.100.232").req(
        `/api/transfers/${splitEmailId}/otp/request`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "nobody@example.com" }),
        },
      );
      assert.equal(missingPowOtp.status, 403);
      assert.equal(missingPowOtp.json.code, "POW_REQUIRED");

      const validOtpPow = await solvePowHeaders("otp_request", "198.51.100.232");
      const firstOtpWithPow = await new ClientJar("198.51.100.232").req(
        `/api/transfers/${splitEmailId}/otp/request`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...validOtpPow,
          },
          body: JSON.stringify({ email: "nobody@example.com" }),
        },
      );
      assert.equal(firstOtpWithPow.status, 410); // splitEmailId was already burned earlier -> PoW passed & route ran

      const replayOtpPow = await new ClientJar("198.51.100.233").req(
        `/api/transfers/${splitEmailId}/otp/request`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...validOtpPow,
          },
          body: JSON.stringify({ email: "nobody@example.com" }),
        },
      );
      assert.equal(replayOtpPow.status, 403);
      assert.equal(replayOtpPow.json.code, "POW_REPLAYED");

      // 21b. CLI Feature Parity (zero MODULE_TYPELESS_PACKAGE_JSON, dropbox upload, transfers list, burn)
      const helpProc = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [
          path.join(process.cwd(), "bin", "gateward.mjs"),
          "--help",
        ]);
        const out = [];
        const err = [];
        child.stdout.on("data", (d) => out.push(d));
        child.stderr.on("data", (d) => err.push(d));
        child.on("error", reject);
        child.on("close", (code) =>
          resolve({
            code,
            stdout: Buffer.concat(out).toString("utf8"),
            stderr: Buffer.concat(err).toString("utf8"),
          }),
        );
      });
      assert.equal(helpProc.code, 0);
      assert.equal(
        helpProc.stderr.includes("MODULE_TYPELESS_PACKAGE_JSON"),
        false,
        `Unexpected typeless package warning: ${helpProc.stderr}`,
      );
      assert.ok(helpProc.stdout.includes("dropbox upload"));
      assert.ok(helpProc.stdout.includes("transfers list"));
      assert.ok(helpProc.stdout.includes("gateward burn"));

      // CLI API key for alice
      const cliKeyRes = await alice.req("/api/developer/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "E2E M11.5 CLI Key",
          scopes: ["transfers:read", "transfers:write"],
        }),
      });
      assert.equal(cliKeyRes.status, 201);
      const cliApiKey = cliKeyRes.json.token;

      // Personal Dropbox + Intake via CLI
      const cliBoxRes = await alice.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "CLI Personal Intake Box",
          max_size_bytes: 5 * 1024 * 1024,
          max_submissions: 5,
          ttl_seconds: 86400,
          intake_schema: [
            { key: "client", label: "Client Name", kind: "text", required: true },
          ],
        }),
      });
      assert.equal(cliBoxRes.status, 201);
      const cliBoxId = cliBoxRes.json.dropbox.id;
      createdDropboxIds.push(cliBoxId);

      const cliTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gw-cli-m115-"));
      const cliSampleFile = path.join(cliTmpDir, "engagement-letter.txt");
      const cliSampleContent = "zero-knowledge-cli-dropbox-upload-payload";
      fs.writeFileSync(cliSampleFile, cliSampleContent, "utf8");

      const runCli = (args) =>
        execFileSync(
          process.execPath,
          [path.join(process.cwd(), "bin", "gateward.mjs"), ...args],
          { encoding: "utf8" },
        );

      const cliPersonalRaw = runCli([
        "dropbox",
        "upload",
        `${BASE_URL}/u/${cliBoxId}`,
        cliSampleFile,
        "--intake",
        "client=CLI Intake Co",
        "--json",
      ]);
      const cliPersonalOut = JSON.parse(cliPersonalRaw.trim());
      assert.equal(cliPersonalOut.dropbox_id, cliBoxId);
      assert.equal(cliPersonalOut.status, "active");
      assert.equal(cliPersonalOut.intake_count, 1);
      createdTransferIds.push(cliPersonalOut.transfer_uuid);

      // Verify Alice decrypts CLI dropbox submission + encrypted intake
      const [cliDecRes, aliceBoxForCli] = await Promise.all([
        alice.req(`/api/transfers/${cliPersonalOut.transfer_uuid}/decrypt-inbound`, {
          method: "POST",
        }),
        alice.req("/api/dropboxes"),
      ]);
      assert.equal(cliDecRes.status, 200);
      assert.equal(aliceBoxForCli.status, 200);
      const alicePrivForCli = await unwrapPrivateKeyWithKek(
        aliceBundle.password,
        aliceBoxForCli.json.account_keys.kdfSalt,
        aliceBoxForCli.json.account_keys.encryptedPrivateKey,
      );
      const cliMtk = await unwrapMtkForRecipient(
        b64uDecode(cliDecRes.json.wrapped_mtk),
        b64uDecode(cliDecRes.json.ephemeral_public_key),
        alicePrivForCli,
        cliPersonalOut.transfer_uuid,
      );
      const cliKeys = await deriveTransferKeys(cliMtk, cliPersonalOut.transfer_uuid);
      const cliMeta = JSON.parse(
        textDecoder.decode(
          await decryptAesGcm(
            cliKeys.metadataKey,
            b64uDecode(cliDecRes.json.encrypted_metadata),
            textEncoder.encode(cliPersonalOut.transfer_uuid),
          ),
        ),
      );
      assert.equal(cliMeta.intakeResponses[0].value, "CLI Intake Co");

      assert.ok(e2eQuorumDropboxId, "Expected Scenario 19 quorum dropbox ID");
      const cliQuorumRaw = runCli([
        "dropbox",
        "upload",
        `${BASE_URL}/u/${e2eQuorumDropboxId}`,
        cliSampleFile,
        "--json",
      ]);
      const cliQuorumOut = JSON.parse(cliQuorumRaw.trim());
      assert.equal(cliQuorumOut.dropbox_id, e2eQuorumDropboxId);
      assert.equal(cliQuorumOut.is_team, true);
      assert.equal(cliQuorumOut.quorum_threshold, 2);
      createdTransferIds.push(cliQuorumOut.transfer_uuid);

      // Send a disposable transfer via CLI to verify `transfers list` + `burn`
      const cliOutRaw = runCli([
        "send",
        cliSampleFile,
        "--api-key",
        cliApiKey,
        "--server",
        BASE_URL,
        "--json",
      ]);
      const cliOutJson = JSON.parse(cliOutRaw.trim());
      createdTransferIds.push(cliOutJson.transfer_uuid);

      const cliListRaw = runCli([
        "transfers",
        "list",
        "--status",
        "active",
        "--limit",
        "20",
        "--api-key",
        cliApiKey,
        "--server",
        BASE_URL,
        "--json",
      ]);
      const cliListJson = JSON.parse(cliListRaw.trim());
      assert.ok(
        cliListJson.transfers.some((t) => t.id === cliOutJson.transfer_uuid),
      );

      const cliBurnRaw = runCli([
        "burn",
        cliOutJson.transfer_uuid,
        "--api-key",
        cliApiKey,
        "--server",
        BASE_URL,
        "--json",
      ]);
      const cliBurnJson = JSON.parse(cliBurnRaw.trim());
      assert.equal(cliBurnJson.transfer_uuid, cliOutJson.transfer_uuid);
      assert.equal(cliBurnJson.status, "burned");
      assert.equal(cliBurnJson.purged, true);
      await assertS3Gone(s3, cliOutJson.transfer_uuid);

      fs.rmSync(cliTmpDir, { recursive: true, force: true });

      // 21c. Custom Domain Cache Invalidation on Delete (real server proxy check)
      const cacheUserEmail = `m115-cache-${Date.now()}@example.com`;
      const cacheUserBundle = await createAccountBundle(cacheUserEmail, "Cache$ecret2026!");
      const cacheJar = new ClientJar("198.51.100.234");
      const cacheSignup = await cacheJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", cacheJar.forwardedIp)),
        },
        body: JSON.stringify({
          email: cacheUserBundle.email,
          kdf_salt: b64uEncode(cacheUserBundle.kdfSalt),
          auth_verifier: b64uEncode(cacheUserBundle.authVerifier),
          public_key: b64uEncode(cacheUserBundle.publicKey),
          encrypted_private_key: b64uEncode(cacheUserBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            cacheUserBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(cacheSignup.status, 201);
      cacheUserBundle.id = cacheSignup.json.user.id;
      createdUserIds.push(cacheUserBundle.id);

      assert.equal(
        (
          await cacheJar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );
      const cacheOrgRes = await cacheJar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Cache Invalidation Org" }),
      });
      assert.equal(cacheOrgRes.status, 201);
      const cacheOrgId = cacheOrgRes.json.organization.id;
      createdOrgIds.push(cacheOrgId);

      const cacheHost = `cache-${Date.now()}.acmecpa.example`;
      const cacheDomAdd = await cacheJar.req(`/api/orgs/${cacheOrgId}/domains`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostname: cacheHost }),
      });
      assert.equal(cacheDomAdd.status, 201);
      const cacheDomId = cacheDomAdd.json.domain.id;
      const cacheDomVer = await cacheJar.req(
        `/api/orgs/${cacheOrgId}/domains/${cacheDomId}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dev_override_txt: cacheDomAdd.json.domain.verificationToken,
          }),
        },
      );
      assert.equal(cacheDomVer.status, 200);

      const cachePersBox = await cacheJar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Cache Test Personal Box",
          max_size_bytes: 5 * 1024 * 1024,
          ttl_seconds: 86400,
        }),
      });
      assert.equal(cachePersBox.status, 201);
      const cachePersBoxId = cachePersBox.json.dropbox.id;
      createdDropboxIds.push(cachePersBoxId);

      const hitWithHost = (hostVal) =>
        new Promise((resolve, reject) => {
          const req = http.request(
            {
              hostname: "127.0.0.1",
              port: PORT,
              path: `/api/dropboxes/${cachePersBoxId}/public`,
              method: "GET",
              headers: { Host: hostVal },
            },
            (res) => {
              res.resume();
              res.on("end", () => resolve(res.statusCode));
            },
          );
          req.on("error", reject);
          req.end();
        });

      // Bound to verified custom domain -> non-org dropbox blocked (410) & cached in proxy memory
      assert.equal(await hitWithHost(cacheHost), 410);
      assert.equal(await hitWithHost(cacheHost), 410);

      // Delete custom domain -> cache immediately invalidated without waiting 30s!
      const delCacheDom = await cacheJar.req(
        `/api/orgs/${cacheOrgId}/domains/${cacheDomId}`,
        { method: "DELETE" },
      );
      assert.equal(delCacheDom.status, 200);
      assert.equal(await hitWithHost(cacheHost), 200);

      // 21d. Standalone Worker Daemon `--once` + email.send payload scrubbing
      const workerEmailAddr = `worker-daemon-${Date.now()}@example.com`;
      const workerEmailJob = await pool.query(
        `INSERT INTO background_jobs (job_type, payload_json, max_attempts)
         VALUES ($1, $2::jsonb, 3)
         RETURNING id`,
        [
          "email.send",
          JSON.stringify({
            to: workerEmailAddr,
            subject: "Gateward Worker Daemon Delivery",
            text: "Delivered asynchronously by scripts/worker.mjs",
            html: "<p>Delivered asynchronously by scripts/worker.mjs</p>",
          }),
        ],
      );
      const workerJobId = workerEmailJob.rows[0].id;
      createdJobIds.push(workerJobId);

      const workerStdout = execFileSync(
        process.execPath,
        [path.join(process.cwd(), "scripts", "worker.mjs"), "--once"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            DATABASE_URL,
            S3_ENDPOINT,
            S3_ACCESS_KEY_ID,
            S3_SECRET_ACCESS_KEY,
            S3_BUCKET,
            SMTP_HOST,
            SMTP_PORT,
            SMTP_SECURE,
            SMTP_FROM,
          },
        },
      );
      assert.ok(workerStdout.includes("[gateward-worker] once complete"));

      const workerJobRow = await pool.query(
        `SELECT status, payload_json FROM background_jobs WHERE id = $1`,
        [workerJobId],
      );
      assert.equal(workerJobRow.rows[0].status, "completed");
      assert.deepEqual(workerJobRow.rows[0].payload_json, {});

      const workerEmailDelivered = await waitForMailpitMessage(
        workerEmailAddr,
        "Worker Daemon Delivery",
      );
      assert.ok(workerEmailDelivered);

      console.log(
        "[21/29] M11.5 Production Hardening (Web Crypto PoW + replay lock, CLI dropbox upload/list/burn & zero typeless warning, domain cache invalidation & standalone worker --once) passed",
      );
    }

    // =========================================================================
    // 22. M11.8 Ephemeral Bi-Directional Client Exchange Rooms (/r/[id]#<roomKey>)
    // =========================================================================
    {
      const m118Suffix = Date.now();
      const createM118User = async (tag, ip) => {
        const email = `m118-${tag}-${m118Suffix}@example.com`;
        const password = `M118Room$${tag}2026!`;
        const bundle = await createAccountBundle(email, password);
        const jar = new ClientJar(ip);
        const sRes = await jar.req("/api/auth/signup", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await solvePowHeaders("auth_signup", jar.forwardedIp)),
          },
          body: JSON.stringify({
            email: bundle.email,
            kdf_salt: b64uEncode(bundle.kdfSalt),
            auth_verifier: b64uEncode(bundle.authVerifier),
            public_key: b64uEncode(bundle.publicKey),
            encrypted_private_key: b64uEncode(bundle.encryptedPrivateKey),
            recovery_encrypted_private_key: b64uEncode(
              bundle.recoveryEncryptedPrivateKey,
            ),
            tos_accepted: true,
          }),
        });
        assert.equal(sRes.status, 201);
        bundle.id = sRes.json.user.id;
        createdUserIds.push(bundle.id);
        const privKey = await unwrapPrivateKeyWithKek(
          password,
          b64uEncode(bundle.kdfSalt),
          b64uEncode(bundle.encryptedPrivateKey),
        );
        return { jar, bundle, privKey };
      };

      const m118Host = await createM118User("host", "198.51.100.240");
      const m118Peer = await createM118User("peer", "198.51.100.241");

      assert.equal(
        (
          await m118Host.jar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );

      const m118OrgRes = await m118Host.jar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "M11.8 Client Exchange Org" }),
      });
      assert.equal(m118OrgRes.status, 201);
      const m118OrgId = m118OrgRes.json.organization.id;
      createdOrgIds.push(m118OrgId);

      const memInv = await m118Host.jar.req(`/api/orgs/${m118OrgId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: m118Peer.bundle.email, role: "member" }),
      });
      assert.equal(memInv.status, 201);
      assert.equal(
        (
          await m118Peer.jar.req(
            `/api/orgs/${m118OrgId}/members/${memInv.json.member.id}/accept`,
            { method: "POST" },
          )
        ).status,
        200,
      );

      // Org security policy requiring PIN & <= 24h TTL on exchange rooms
      const polRes = await m118Host.jar.req(`/api/orgs/${m118OrgId}/policies`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          require_pin: true,
          require_split_key_email: false,
          force_burn_after_view: false,
          max_ttl_seconds: 86400,
          allowed_recipient_domains: [],
        }),
      });
      assert.equal(polRes.status, 200);

      const hkdfDeriveBits = async (ikm, salt, info, bitLen) => {
        const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
        const bits = await subtle.deriveBits(
          { name: "HKDF", hash: "SHA-256", salt, info: textEncoder.encode(info) },
          key,
          bitLen,
        );
        return new Uint8Array(bits);
      };
      const hkdfDeriveAes = async (ikm, salt, info) => {
        const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveKey"]);
        return subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt, info: textEncoder.encode(info) },
          key,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        );
      };
      const concatRoomIkm = (rKey, pKey) => {
        const out = new Uint8Array(rKey.byteLength + (pKey ? pKey.byteLength : 0));
        out.set(rKey, 0);
        if (pKey) out.set(pKey, rKey.byteLength);
        return out;
      };
      const wrapRoomKeyX25519 = async (rKey, recPubBytes, rId, uid, pKey) => {
        const eph = await subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
        const ephPub = new Uint8Array(await subtle.exportKey("raw", eph.publicKey));
        const recPub = await subtle.importKey("raw", recPubBytes, { name: "X25519" }, false, []);
        const shared = new Uint8Array(
          await subtle.deriveBits({ name: "X25519", public: recPub }, eph.privateKey, 256),
        );
        const wrapKey = await hkdfDeriveAes(
          shared,
          textEncoder.encode(rId),
          "gateward-v1-room-key-wrap",
        );
        const wrapped = await encryptAesGcm(
          wrapKey,
          concatRoomIkm(rKey, pKey),
          textEncoder.encode(`${rId}:${uid}`),
        );
        return { ephemeral_public_key: b64uEncode(ephPub), wrapped_room_key: b64uEncode(wrapped) };
      };
      const unwrapRoomKeyX25519 = async (wrappedB64, ephPubB64, privKeyPkcs8, rId, uid) => {
        const privKeyObj = await subtle.importKey(
          "pkcs8",
          privKeyPkcs8,
          { name: "X25519" },
          false,
          ["deriveBits"],
        );
        const ephPub = await subtle.importKey("raw", b64uDecode(ephPubB64), { name: "X25519" }, false, []);
        const shared = new Uint8Array(
          await subtle.deriveBits({ name: "X25519", public: ephPub }, privKeyObj, 256),
        );
        const wrapKey = await hkdfDeriveAes(
          shared,
          textEncoder.encode(rId),
          "gateward-v1-room-key-wrap",
        );
        const plain = await decryptAesGcm(
          wrapKey,
          b64uDecode(wrappedB64),
          textEncoder.encode(`${rId}:${uid}`),
        );
        return {
          roomKey: plain.slice(0, 32),
          pinKey: plain.byteLength === 64 ? plain.slice(32) : undefined,
        };
      };

      // 22a. Org Policy Enforcement: PIN-less room rejected 403 ORG_POLICY_VIOLATION
      const badPolicyRoomId = webcrypto.randomUUID();
      const badPolicyKey = webcrypto.getRandomValues(new Uint8Array(32));
      const badPolicyVerifier = await hkdfDeriveBits(
        badPolicyKey,
        textEncoder.encode(badPolicyRoomId),
        "gateward-v1-room-auth",
        256,
      );
      const badPolicyMetaKey = await hkdfDeriveAes(
        badPolicyKey,
        textEncoder.encode(badPolicyRoomId),
        "gateward-v1-room-meta",
      );
      const badPolicyMetaEnc = await encryptAesGcm(
        badPolicyMetaKey,
        textEncoder.encode(JSON.stringify({ version: 1, title: "Policy Reject Room" })),
        textEncoder.encode(`gateward-v1-room-meta:${badPolicyRoomId}`),
      );
      const policyRejectRes = await m118Host.jar.req("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: badPolicyRoomId,
          organization_id: m118OrgId,
          encrypted_room_meta: b64uEncode(badPolicyMetaEnc),
          access_verifier: b64uEncode(badPolicyVerifier),
          ttl_seconds: 3600,
          recipient_envelopes: [
            {
              user_id: m118Host.bundle.id,
              ...(await wrapRoomKeyX25519(
                badPolicyKey,
                m118Host.bundle.publicKey,
                badPolicyRoomId,
                m118Host.bundle.id,
              )),
            },
          ],
        }),
      });
      assert.equal(policyRejectRes.status, 403);
      assert.equal(policyRejectRes.json.code, "ORG_POLICY_VIOLATION");
      assert.equal(policyRejectRes.json.rule, "require_pin");

      // Create compliant PIN-protected Team Exchange Room
      const roomId = webcrypto.randomUUID();
      createdRoomIds.push(roomId);
      const roomKey = webcrypto.getRandomValues(new Uint8Array(32));
      const roomPin = "774411";
      const roomPinSalt = webcrypto.getRandomValues(new Uint8Array(16));
      const roomPinSplit = await deriveSplitPinKeys(roomPin, roomPinSalt);
      const roomIkm = concatRoomIkm(roomKey, roomPinSplit.pinKey);
      const roomAuthVerifier = await hkdfDeriveBits(
        roomIkm,
        textEncoder.encode(roomId),
        "gateward-v1-room-auth",
        256,
      );
      const roomMetaKey = await hkdfDeriveAes(
        roomIkm,
        textEncoder.encode(roomId),
        "gateward-v1-room-meta",
      );
      const secretRoomTitle = "Confidential M11.8 Audit Room";
      const roomMetaEnc = await encryptAesGcm(
        roomMetaKey,
        textEncoder.encode(
          JSON.stringify({ version: 1, title: secretRoomTitle, description: "PIN Protected" }),
        ),
        textEncoder.encode(`gateward-v1-room-meta:${roomId}`),
      );
      const createRoomRes = await m118Host.jar.req("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: roomId,
          organization_id: m118OrgId,
          encrypted_room_meta: b64uEncode(roomMetaEnc),
          access_verifier: b64uEncode(roomAuthVerifier),
          ttl_seconds: 3600,
          pin_salt: b64uEncode(roomPinSalt),
          pin_auth_verifier: b64uEncode(roomPinSplit.pinAuthVerifier),
          recipient_envelopes: [
            {
              user_id: m118Host.bundle.id,
              ...(await wrapRoomKeyX25519(
                roomKey,
                m118Host.bundle.publicKey,
                roomId,
                m118Host.bundle.id,
                roomPinSplit.pinKey,
              )),
            },
            {
              user_id: m118Peer.bundle.id,
              ...(await wrapRoomKeyX25519(
                roomKey,
                m118Peer.bundle.publicKey,
                roomId,
                m118Peer.bundle.id,
                roomPinSplit.pinKey,
              )),
            },
          ],
        }),
      });
      assert.equal(createRoomRes.status, 201, `Create room failed: ${createRoomRes.text}`);

      // 22b. Guest PoW + Knowledge-of-Key + 5-strike Auto-Burn Check
      const infoRes = await new ClientJar("198.51.100.242").req(`/api/rooms/${roomId}/info`);
      assert.equal(infoRes.status, 200);
      assert.equal(infoRes.json.pin_required, true);
      assert.ok(infoRes.json.pin_salt);

      const noPowAccess = await new ClientJar("198.51.100.242").req(
        `/api/rooms/${roomId}/access`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            access_verifier: b64uEncode(roomAuthVerifier),
            pin_auth_verifier: b64uEncode(roomPinSplit.pinAuthVerifier),
          }),
        },
      );
      assert.equal(noPowAccess.status, 403);
      assert.equal(noPowAccess.json.code, "POW_REQUIRED");

      const wrongKeyAccess = await new ClientJar("198.51.100.242").req(
        `/api/rooms/${roomId}/access`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await solvePowHeaders("room_access", "198.51.100.242")),
          },
          body: JSON.stringify({
            access_verifier: b64uEncode(webcrypto.getRandomValues(new Uint8Array(32))),
            pin_auth_verifier: b64uEncode(roomPinSplit.pinAuthVerifier),
          }),
        },
      );
      assert.equal(wrongKeyAccess.status, 401);
      assert.equal(wrongKeyAccess.json.error, "INVALID_ROOM_KEY");

      // Dedicated throwaway PIN room for 5-strike auto-burn
      const lockRoomId = webcrypto.randomUUID();
      createdRoomIds.push(lockRoomId);
      const lockRoomKey = webcrypto.getRandomValues(new Uint8Array(32));
      const lockPinSalt = webcrypto.getRandomValues(new Uint8Array(16));
      const lockPinSplit = await deriveSplitPinKeys("112233", lockPinSalt);
      const lockIkm = concatRoomIkm(lockRoomKey, lockPinSplit.pinKey);
      const lockAuthVerifier = await hkdfDeriveBits(
        lockIkm,
        textEncoder.encode(lockRoomId),
        "gateward-v1-room-auth",
        256,
      );
      const lockMetaKey = await hkdfDeriveAes(
        lockIkm,
        textEncoder.encode(lockRoomId),
        "gateward-v1-room-meta",
      );
      const lockMetaEnc = await encryptAesGcm(
        lockMetaKey,
        textEncoder.encode(JSON.stringify({ version: 1, title: "5-Strike Lock Test" })),
        textEncoder.encode(`gateward-v1-room-meta:${lockRoomId}`),
      );
      assert.equal(
        (
          await m118Host.jar.req("/api/rooms", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              room_id: lockRoomId,
              organization_id: m118OrgId,
              encrypted_room_meta: b64uEncode(lockMetaEnc),
              access_verifier: b64uEncode(lockAuthVerifier),
              ttl_seconds: 3600,
              pin_salt: b64uEncode(lockPinSalt),
              pin_auth_verifier: b64uEncode(lockPinSplit.pinAuthVerifier),
              recipient_envelopes: [
                {
                  user_id: m118Host.bundle.id,
                  ...(await wrapRoomKeyX25519(
                    lockRoomKey,
                    m118Host.bundle.publicKey,
                    lockRoomId,
                    m118Host.bundle.id,
                    lockPinSplit.pinKey,
                  )),
                },
              ],
            }),
          })
        ).status,
        201,
      );

      const wrongPinSplit = await deriveSplitPinKeys("000000", lockPinSalt);
      for (let attempt = 1; attempt <= 5; attempt++) {
        const res = await new ClientJar("198.51.100.243").req(
          `/api/rooms/${lockRoomId}/access`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(await solvePowHeaders("room_access", "198.51.100.243")),
            },
            body: JSON.stringify({
              access_verifier: b64uEncode(lockAuthVerifier),
              pin_auth_verifier: b64uEncode(wrongPinSplit.pinAuthVerifier),
            }),
          },
        );
        if (attempt < 5) {
          assert.equal(res.status, 401);
          assert.equal(res.json.attempts_remaining, 5 - attempt);
        } else {
          assert.equal(res.status, 410);
          assert.equal(res.json.code, "ROOM_PIN_LOCKED");
        }
      }
      const lockedDb = await pool.query(
        `SELECT status, octet_length(encrypted_room_meta) AS meta_len FROM exchange_rooms WHERE id = $1`,
        [lockRoomId],
      );
      assert.equal(lockedDb.rows[0].status, "burned");
      assert.equal(lockedDb.rows[0].meta_len, 0);

      // 22c. Bi-Directional Encrypted Notes & Chunked File Exchange
      const deriveItemKeysE2E = async (rIkm, rId, iId) => {
        const salt = textEncoder.encode(`${rId}:${iId}`);
        return {
          itemMetaKey: await hkdfDeriveAes(rIkm, salt, "gateward-v1-room-item-meta"),
          itemPayloadKey: await hkdfDeriveAes(rIkm, salt, "gateward-v1-room-item-payload"),
        };
      };

      const hostNoteId = webcrypto.randomUUID();
      const hostNoteText = "HostSecretNote: Upload signed Form 8879";
      const hostNoteKeys = await deriveItemKeysE2E(roomIkm, roomId, hostNoteId);
      const hostNoteRes = await m118Host.jar.req(`/api/rooms/${roomId}/items/note`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: hostNoteId,
          encrypted_metadata: b64uEncode(
            await encryptAesGcm(
              hostNoteKeys.itemMetaKey,
              textEncoder.encode(
                JSON.stringify({ version: 1, kind: "note", originalSizeBytes: hostNoteText.length }),
              ),
              textEncoder.encode(`gateward-v1-room-item-meta:${roomId}:${hostNoteId}`),
            ),
          ),
          encrypted_note: b64uEncode(
            await encryptAesGcm(
              hostNoteKeys.itemPayloadKey,
              textEncoder.encode(hostNoteText),
              textEncoder.encode(`gateward-v1-room-note:${roomId}:${hostNoteId}`),
            ),
          ),
        }),
      });
      assert.equal(hostNoteRes.status, 201);

      const hostFileId = webcrypto.randomUUID();
      const hostFileBytes = textEncoder.encode("host-engagement-pdf-bytes-v1");
      const hostFileKeys = await deriveItemKeysE2E(roomIkm, roomId, hostFileId);
      const hostFileInit = await m118Host.jar.req(`/api/rooms/${roomId}/items/init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: hostFileId,
          chunk_count: 1,
          total_size_bytes: hostFileBytes.byteLength,
        }),
      });
      assert.equal(hostFileInit.status, 201);
      assert.equal(
        (
          await fetch(hostFileInit.json.upload_urls[0], {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: await encryptAesGcm(
              hostFileKeys.itemPayloadKey,
              hostFileBytes,
              buildChunkAad(hostFileId, 0, true),
            ),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await m118Host.jar.req(`/api/rooms/${roomId}/items/${hostFileId}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              encrypted_metadata: b64uEncode(
                await encryptAesGcm(
                  hostFileKeys.itemMetaKey,
                  textEncoder.encode(
                    JSON.stringify({
                      version: 1,
                      kind: "file",
                      filename: "host-engagement.pdf",
                      mimeType: "application/pdf",
                      originalSizeBytes: hostFileBytes.byteLength,
                      chunkCount: 1,
                      chunkSizeBytes: 5 * 1024 * 1024,
                    }),
                  ),
                  textEncoder.encode(`gateward-v1-room-item-meta:${roomId}:${hostFileId}`),
                ),
              ),
            }),
          })
        ).status,
        200,
      );

      // Guest unlocks with PoW + roomAuthVerifier + PIN
      const guestJar = new ClientJar("198.51.100.244");
      const guestAccessRes = await guestJar.req(`/api/rooms/${roomId}/access`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("room_access", "198.51.100.244")),
        },
        body: JSON.stringify({
          access_verifier: b64uEncode(roomAuthVerifier),
          pin_auth_verifier: b64uEncode(roomPinSplit.pinAuthVerifier),
        }),
      });
      assert.equal(guestAccessRes.status, 200);
      assert.equal(guestAccessRes.json.role, "guest");
      const guestToken = guestAccessRes.json.room_token;
      assert.ok(guestToken);
      assert.equal(guestAccessRes.json.items.length, 2);

      // Guest decrypts host file via /download
      const guestDlRes = await guestJar.req(
        `/api/rooms/${roomId}/items/${hostFileId}/download`,
        { headers: { "x-gateward-room-token": guestToken } },
      );
      assert.equal(guestDlRes.status, 200);
      const decHostFileBytes = await decryptAesGcm(
        hostFileKeys.itemPayloadKey,
        new Uint8Array(
          await (await fetch(guestDlRes.json.download_urls[0])).arrayBuffer(),
        ),
        buildChunkAad(hostFileId, 0, true),
      );
      assert.deepEqual(decHostFileBytes, hostFileBytes);

      // Guest posts encrypted note + chunked file back to host
      const guestNoteId = webcrypto.randomUUID();
      const guestNoteText = "GuestSecretReply: Signed 8879 attached cleanly";
      const guestNoteKeys = await deriveItemKeysE2E(roomIkm, roomId, guestNoteId);
      assert.equal(
        (
          await guestJar.req(`/api/rooms/${roomId}/items/note`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-gateward-room-token": guestToken,
            },
            body: JSON.stringify({
              item_id: guestNoteId,
              encrypted_metadata: b64uEncode(
                await encryptAesGcm(
                  guestNoteKeys.itemMetaKey,
                  textEncoder.encode(
                    JSON.stringify({ version: 1, kind: "note", originalSizeBytes: guestNoteText.length }),
                  ),
                  textEncoder.encode(`gateward-v1-room-item-meta:${roomId}:${guestNoteId}`),
                ),
              ),
              encrypted_note: b64uEncode(
                await encryptAesGcm(
                  guestNoteKeys.itemPayloadKey,
                  textEncoder.encode(guestNoteText),
                  textEncoder.encode(`gateward-v1-room-note:${roomId}:${guestNoteId}`),
                ),
              ),
            }),
          })
        ).status,
        201,
      );

      const guestFileId = webcrypto.randomUUID();
      const guestFileBytes = textEncoder.encode("guest-signed-8879-payload-data");
      const guestFileKeys = await deriveItemKeysE2E(roomIkm, roomId, guestFileId);
      const guestFileInit = await guestJar.req(`/api/rooms/${roomId}/items/init`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-gateward-room-token": guestToken,
        },
        body: JSON.stringify({
          item_id: guestFileId,
          chunk_count: 1,
          total_size_bytes: guestFileBytes.byteLength,
        }),
      });
      assert.equal(guestFileInit.status, 201);
      assert.equal(
        (
          await fetch(guestFileInit.json.upload_urls[0], {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: await encryptAesGcm(
              guestFileKeys.itemPayloadKey,
              guestFileBytes,
              buildChunkAad(guestFileId, 0, true),
            ),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await guestJar.req(`/api/rooms/${roomId}/items/${guestFileId}/complete`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-gateward-room-token": guestToken,
            },
            body: JSON.stringify({
              encrypted_metadata: b64uEncode(
                await encryptAesGcm(
                  guestFileKeys.itemMetaKey,
                  textEncoder.encode(
                    JSON.stringify({
                      version: 1,
                      kind: "file",
                      filename: "guest-signed-8879.pdf",
                      mimeType: "application/pdf",
                      originalSizeBytes: guestFileBytes.byteLength,
                      chunkCount: 1,
                      chunkSizeBytes: 5 * 1024 * 1024,
                    }),
                  ),
                  textEncoder.encode(`gateward-v1-room-item-meta:${roomId}:${guestFileId}`),
                ),
              ),
            }),
          })
        ).status,
        200,
      );

      // Peer org member unlocks via X25519 envelope (no #roomKey or PIN needed!) and decrypts guest items
      const peerAccessRes = await m118Peer.jar.req(`/api/rooms/${roomId}/access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(peerAccessRes.status, 200);
      assert.equal(peerAccessRes.json.role, "host");
      assert.equal(peerAccessRes.json.items.length, 4);
      const unwrappedPeer = await unwrapRoomKeyX25519(
        peerAccessRes.json.key_envelope.wrapped_room_key,
        peerAccessRes.json.key_envelope.ephemeral_public_key,
        m118Peer.privKey,
        roomId,
        m118Peer.bundle.id,
      );
      const peerIkm = concatRoomIkm(unwrappedPeer.roomKey, unwrappedPeer.pinKey);
      const peerRoomMeta = JSON.parse(
        textDecoder.decode(
          await decryptAesGcm(
            await hkdfDeriveAes(peerIkm, textEncoder.encode(roomId), "gateward-v1-room-meta"),
            b64uDecode(peerAccessRes.json.room.encrypted_room_meta),
            textEncoder.encode(`gateward-v1-room-meta:${roomId}`),
          ),
        ),
      );
      assert.equal(peerRoomMeta.title, secretRoomTitle);

      const peerGuestNote = peerAccessRes.json.items.find((it) => it.id === guestNoteId);
      const peerNoteKeys = await deriveItemKeysE2E(peerIkm, roomId, guestNoteId);
      const decPeerNote = textDecoder.decode(
        await decryptAesGcm(
          peerNoteKeys.itemPayloadKey,
          b64uDecode(peerGuestNote.encrypted_note),
          textEncoder.encode(`gateward-v1-room-note:${roomId}:${guestNoteId}`),
        ),
      );
      assert.equal(decPeerNote, guestNoteText);

      // Verify zero plaintext in Postgres exchange_rooms & room_items
      const dbRoomRows = await pool.query(
        `SELECT er.encrypted_room_meta, ri.encrypted_metadata, ri.encrypted_note
         FROM exchange_rooms er
         JOIN room_items ri ON ri.room_id = er.id
         WHERE er.id = $1`,
        [roomId],
      );
      for (const r of dbRoomRows.rows) {
        const dump = [
          Buffer.from(r.encrypted_room_meta).toString("utf8"),
          Buffer.from(r.encrypted_metadata).toString("utf8"),
          r.encrypted_note ? Buffer.from(r.encrypted_note).toString("utf8") : "",
        ].join("|");
        assert.equal(dump.includes(secretRoomTitle), false);
        assert.equal(dump.includes(hostNoteText), false);
        assert.equal(dump.includes(guestNoteText), false);
        assert.equal(dump.includes("guest-signed-8879.pdf"), false);
      }

      // 22d. Host kill-switch burn, ciphertext shredding, guest token revocation & Ed25519 Room Receipt
      const burnRoomRes = await m118Host.jar.req(`/api/rooms/${roomId}/burn`, {
        method: "POST",
      });
      assert.equal(burnRoomRes.status, 200);
      assert.equal(burnRoomRes.json.status, "burned");
      assert.equal(burnRoomRes.json.purged, true);

      // S3 objects under rooms/<roomId>/ must be gone
      for (const itemUuid of [hostFileId, guestFileId]) {
        let missing = false;
        try {
          await s3.send(
            new HeadObjectCommand({
              Bucket: S3_BUCKET,
              Key: `rooms/${roomId}/items/${itemUuid}/chunk-0`,
            }),
          );
        } catch {
          missing = true;
        }
        assert.equal(missing, true, `Expected room chunk ${itemUuid} purged from S3`);
      }

      // Zero lingering ciphertext in Postgres
      const burnedRoomCheck = await pool.query(
        `SELECT
           status,
           octet_length(encrypted_room_meta) AS meta_len,
           (SELECT COUNT(*)::int FROM room_key_envelopes WHERE room_id = $1) AS env_cnt,
           (SELECT COUNT(*)::int FROM room_items WHERE room_id = $1 AND (status <> 'purged' OR encrypted_note IS NOT NULL OR octet_length(encrypted_metadata) > 0)) AS dirty_items
         FROM exchange_rooms WHERE id = $1`,
        [roomId],
      );
      assert.equal(burnedRoomCheck.rows[0].status, "burned");
      assert.equal(burnedRoomCheck.rows[0].meta_len, 0);
      assert.equal(burnedRoomCheck.rows[0].env_cnt, 0);
      assert.equal(burnedRoomCheck.rows[0].dirty_items, 0);

      // Existing guest token is immediately rejected (410)
      const guestPostBurnNote = await guestJar.req(`/api/rooms/${roomId}/items/note`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-gateward-room-token": guestToken,
        },
        body: JSON.stringify({
          item_id: webcrypto.randomUUID(),
          encrypted_metadata: b64uEncode(new Uint8Array(32)),
          encrypted_note: b64uEncode(new Uint8Array(32)),
        }),
      });
      assert.equal(guestPostBurnNote.status, 410);

      // Ed25519 Room Shredding Receipt verified offline via CLI
      const roomReceiptRes = await m118Host.jar.req(`/api/rooms/${roomId}/receipt`);
      assert.equal(roomReceiptRes.status, 200);
      assert.equal(roomReceiptRes.json.receipt.version, "gateward-room-receipt-v1");
      assert.equal(roomReceiptRes.json.receipt.item_count, 4);
      assert.equal(roomReceiptRes.json.receipt.chunks_purged, true);
      assert.equal(roomReceiptRes.json.receipt.envelopes_purged, true);
      assert.ok(roomReceiptRes.json.receipt.audit_event_hashes.length >= 2);

      const rrTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gw-room-receipt-"));
      try {
        const rrPath = path.join(rrTmpDir, "room-receipt.json");
        fs.writeFileSync(rrPath, roomReceiptRes.text, "utf8");
        const cliVerifyRaw = execFileSync(
          process.execPath,
          [path.join(process.cwd(), "bin", "gateward.mjs"), "receipt", "verify", rrPath, "--json"],
          { encoding: "utf8" },
        );
        const cliVerifyJson = JSON.parse(cliVerifyRaw.trim());
        assert.equal(cliVerifyJson.valid, true);
        assert.equal(cliVerifyJson.receiptType, "room");
        assert.equal(cliVerifyJson.roomId, roomId);
      } finally {
        fs.rmSync(rrTmpDir, { recursive: true, force: true });
      }

      console.log(
        "[22/29] M11.8 Ephemeral Client Exchange Rooms (policy + PoW + 5-strike burn, bi-directional host/guest note+file exchange, X25519 team unlock, burn purge & Ed25519 receipt) passed",
      );
    }

    // =========================================================================
    // 23. M13.5 Account Ergonomics, 3-Tier Recovery, Email Change, Ownership Transfer & Account Delete
    // =========================================================================
    {
      const m135Suffix = Date.now();
      const createM135User = async (tag, ip) => {
        const email = `m135-${tag}-${m135Suffix}@example.com`;
        const password = `M135Init$${tag}2026!`;
        const bundle = await createAccountBundle(email, password);
        const jar = new ClientJar(ip);
        const sRes = await jar.req("/api/auth/signup", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await solvePowHeaders("auth_signup", jar.forwardedIp)),
          },
          body: JSON.stringify({
            email: bundle.email,
            kdf_salt: b64uEncode(bundle.kdfSalt),
            auth_verifier: b64uEncode(bundle.authVerifier),
            public_key: b64uEncode(bundle.publicKey),
            encrypted_private_key: b64uEncode(bundle.encryptedPrivateKey),
            recovery_encrypted_private_key: b64uEncode(
              bundle.recoveryEncryptedPrivateKey,
            ),
            tos_accepted: true,
          }),
        });
        assert.equal(sRes.status, 201);
        bundle.id = sRes.json.user.id;
        createdUserIds.push(bundle.id);
        const privKey = await unwrapPrivateKeyWithKek(
          password,
          b64uEncode(bundle.kdfSalt),
          b64uEncode(bundle.encryptedPrivateKey),
        );
        return { jar, bundle, privKey };
      };

      const userA = await createM135User("owner", "198.51.100.244");
      const userB = await createM135User("member", "198.51.100.245");

      // Upgrade userA to team, create org, invite+accept userB
      assert.equal(
        (
          await userA.jar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );
      const orgRes = await userA.jar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "M13.5 Lifecycle Org" }),
      });
      assert.equal(orgRes.status, 201);
      const orgId = orgRes.json.organization.id;
      createdOrgIds.push(orgId);

      const invRes = await userA.jar.req(`/api/orgs/${orgId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: userB.bundle.email, role: "member" }),
      });
      assert.equal(invRes.status, 201);
      const memberBId = invRes.json.member.id;
      assert.equal(
        (
          await userB.jar.req(
            `/api/orgs/${orgId}/members/${memberBId}/accept`,
            { method: "POST" },
          )
        ).status,
        200,
      );

      // Create org-scoped dropbox + org-scoped room + personal transfer + personal room under userA
      const orgBoxRes = await userA.jar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Surviving Team Dropbox",
          organization_id: orgId,
          expires_in_hours: 24,
        }),
      });
      assert.equal(orgBoxRes.status, 201);
      const orgDropboxId = orgBoxRes.json.dropbox.id;
      createdDropboxIds.push(orgDropboxId);

      const createMinimalRoom = async (orgScopeId) => {
        const roomKey = webcrypto.getRandomValues(new Uint8Array(32));
        const hkdfBase = await subtle.importKey("raw", roomKey, "HKDF", false, ["deriveBits", "deriveKey"]);
        const accessVerifier = new Uint8Array(
          await subtle.deriveBits(
            { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: textEncoder.encode("gateward-v1-room-auth") },
            hkdfBase,
            256,
          ),
        );
        const roomMetaKey = await subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: textEncoder.encode("gateward-v1-room-meta") },
          hkdfBase,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt"],
        );
        const roomUuid = webcrypto.randomUUID();
        const encMeta = await encryptAesGcm(
          roomMetaKey,
          textEncoder.encode(JSON.stringify({ v: 1, title: orgScopeId ? "Org Room" : "Personal Room" })),
          textEncoder.encode(`gateward-v1-room-meta:${roomUuid}`),
        );
        const wrapForA = await (async () => {
          const eph = await subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
          const ephPub = new Uint8Array(await subtle.exportKey("raw", eph.publicKey));
          const recPub = await subtle.importKey("raw", userA.bundle.publicKey, { name: "X25519" }, false, []);
          const shared = new Uint8Array(await subtle.deriveBits({ name: "X25519", public: recPub }, eph.privateKey, 256));
          const wHkdf = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
          const wKey = await subtle.deriveKey(
            { name: "HKDF", hash: "SHA-256", salt: textEncoder.encode(roomUuid), info: textEncoder.encode("gateward-v1-room-key-wrap") },
            wHkdf,
            { name: "AES-GCM", length: 256 },
            false,
            ["encrypt"],
          );
          const wrapped = await encryptAesGcm(wKey, roomKey, textEncoder.encode(`${roomUuid}:${userA.bundle.id}`));
          return {
            user_id: userA.bundle.id,
            recipient_key_version: 1,
            ephemeral_public_key: b64uEncode(ephPub),
            wrapped_room_key: b64uEncode(wrapped),
          };
        })();
        const rRes = await userA.jar.req("/api/rooms", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            room_id: roomUuid,
            ...(orgScopeId ? { organization_id: orgScopeId } : {}),
            encrypted_room_meta: b64uEncode(encMeta),
            access_verifier: b64uEncode(accessVerifier),
            ttl_seconds: 86400,
            recipient_envelopes: [wrapForA],
          }),
        });
        assert.equal(rRes.status, 201);
        createdRoomIds.push(roomUuid);
        return roomUuid;
      };

      const orgRoomId = await createMinimalRoom(orgId);
      const personalRoomId = await createMinimalRoom(null);

      // Personal outbound transfer owned by userA
      const pEncMeta = b64uEncode(new Uint8Array(40));
      const pTransferInit = await userA.jar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 48,
          expires_in_hours: 24,
          burn_after_view: false,
          encrypted_metadata: pEncMeta,
        }),
      });
      assert.equal(pTransferInit.status, 201);
      const personalTransferId = pTransferInit.json.transfer_uuid;
      createdTransferIds.push(personalTransferId);
      const putChunkRes = await fetch(pTransferInit.json.upload_urls[0], {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Uint8Array(48 + 28),
      });
      assert.equal(putChunkRes.status, 200);
      const pTransferDone = await userA.jar.req(
        `/api/transfers/${personalTransferId}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ encrypted_metadata: pEncMeta }),
        },
      );
      assert.equal(pTransferDone.status, 200);
      await assertS3Present(s3, personalTransferId);

      // 23d check early: Preferences API
      const prefPatch = await userA.jar.req("/api/account/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vault_auto_lock_minutes: 15,
          notify_on_transfer_viewed: false,
        }),
      });
      assert.equal(prefPatch.status, 200);
      assert.equal(prefPatch.json.preferences.vault_auto_lock_minutes, 15);
      assert.equal(prefPatch.json.preferences.notify_on_transfer_viewed, false);
      const prefGet = await userA.jar.req("/api/account/preferences");
      assert.equal(prefGet.status, 200);
      assert.equal(prefGet.json.preferences.vault_auto_lock_minutes, 15);

      // 23a. Tier 3 Email Password Reset Escape Hatch
      await clearMailpitMessages();
      const resetReqRes = await fetch(
        `${BASE_URL}/api/auth/password-reset/request`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.246",
            ...(await solvePowHeaders("password_reset", "198.51.100.246")),
          },
          body: JSON.stringify({ email: userA.bundle.email }),
        },
      );
      assert.equal(resetReqRes.status, 200);

      const resetEmailMsg = await waitForMailpitMessage(
        userA.bundle.email,
        "Reset your Gateward password",
      );
      const resetTokenMatch = String(resetEmailMsg.Text ?? "").match(
        /\/reset-password#([A-Za-z0-9_-]+)/,
      );
      assert.ok(resetTokenMatch, "Expected /reset-password#<token> in email");
      const resetToken = resetTokenMatch[1];

      const validateResetRes = await fetch(
        `${BASE_URL}/api/auth/password-reset/validate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.246",
          },
          body: JSON.stringify({ token: resetToken }),
        },
      );
      assert.equal(validateResetRes.status, 200);
      assert.equal((await validateResetRes.json()).valid, true);

      const newPasswordA = `M135ResetNew!${m135Suffix}`;
      const resetBundleA = await createAccountBundle(
        userA.bundle.email,
        newPasswordA,
      );
      const resetCompleteRes = await fetch(
        `${BASE_URL}/api/auth/password-reset/complete`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.246",
          },
          body: JSON.stringify({
            token: resetToken,
            kdf_salt: b64uEncode(resetBundleA.kdfSalt),
            auth_verifier: b64uEncode(resetBundleA.authVerifier),
            public_key: b64uEncode(resetBundleA.publicKey),
            encrypted_private_key: b64uEncode(
              resetBundleA.encryptedPrivateKey,
            ),
            recovery_encrypted_private_key: b64uEncode(
              resetBundleA.recoveryEncryptedPrivateKey,
            ),
          }),
        },
      );
      assert.equal(resetCompleteRes.status, 200);
      const resetCompleteJson = await resetCompleteRes.json();
      assert.equal(resetCompleteJson.key_version, 2);

      // Old session of userA must be revoked (401) & replay must fail (400)
      assert.equal((await userA.jar.req("/api/auth/me")).status, 401);
      const replayResetRes = await fetch(
        `${BASE_URL}/api/auth/password-reset/complete`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.246",
          },
          body: JSON.stringify({
            token: resetToken,
            kdf_salt: b64uEncode(resetBundleA.kdfSalt),
            auth_verifier: b64uEncode(resetBundleA.authVerifier),
            public_key: b64uEncode(resetBundleA.publicKey),
            encrypted_private_key: b64uEncode(
              resetBundleA.encryptedPrivateKey,
            ),
            recovery_encrypted_private_key: b64uEncode(
              resetBundleA.recoveryEncryptedPrivateKey,
            ),
          }),
        },
      );
      assert.equal(replayResetRes.status, 400);

      // Login userA with new password & unwrap v2 private key
      const userANewJar = new ClientJar("198.51.100.244");
      const loginResetRes = await userANewJar.req("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userA.bundle.email,
          auth_verifier: b64uEncode(resetBundleA.authVerifier),
        }),
      });
      assert.equal(loginResetRes.status, 200);
      const userAV2Priv = await unwrapPrivateKeyWithKek(
        newPasswordA,
        b64uEncode(resetBundleA.kdfSalt),
        loginResetRes.json.encrypted_private_key,
      );

      // 23b. Tier 2 Recovery Key Rotation (ECDH Proof-Protected)
      const rkInitRes = await userANewJar.req("/api/auth/recovery-key/init", {
        method: "POST",
      });
      assert.equal(rkInitRes.status, 200);
      const rkProof = await computeRecoveryProof(
        userAV2Priv,
        b64uDecode(rkInitRes.json.server_ephemeral_public_key),
        rkInitRes.json.challenge_id,
      );
      const rotatedRecoveryRaw = webcrypto.getRandomValues(new Uint8Array(32));
      const rotatedRecAes = await subtle.importKey(
        "raw",
        rotatedRecoveryRaw,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt"],
      );
      const rotatedWrappedPriv = await encryptAesGcm(
        rotatedRecAes,
        userAV2Priv,
        textEncoder.encode("gateward-v1-account-privkey-recovery"),
      );
      const rkRotateRes = await userANewJar.req(
        "/api/auth/recovery-key/rotate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            challenge_id: rkInitRes.json.challenge_id,
            recovery_proof: b64uEncode(rkProof),
            recovery_encrypted_private_key: b64uEncode(rotatedWrappedPriv),
          }),
        },
      );
      assert.equal(rkRotateRes.status, 200);

      // Confirm recovery/init returns newly wrapped key (old fails, new succeeds)
      const recCheckInit = await userANewJar.req("/api/auth/recovery/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: userA.bundle.email }),
      });
      assert.equal(recCheckInit.status, 200);
      await assert.rejects(
        () =>
          unwrapPrivateKeyWithRecovery(
            resetBundleA.recoveryKeyRaw,
            recCheckInit.json.recovery_encrypted_private_key,
          ),
        "Old Recovery Key must fail after rotation",
      );
      const recUnwrapped = await unwrapPrivateKeyWithRecovery(
        rotatedRecoveryRaw,
        recCheckInit.json.recovery_encrypted_private_key,
      );
      assert.equal(b64uEncode(recUnwrapped), b64uEncode(userAV2Priv));

      // 23c. Email Change Flow + Token Hygiene
      await clearMailpitMessages();
      const staleNewEmail = `m135-stale-${m135Suffix}@example.com`;
      const finalNewEmail = `m135-updated-${m135Suffix}@example.com`;

      assert.equal(
        (
          await userANewJar.req("/api/account/email-change/request", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ new_email: staleNewEmail }),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await userANewJar.req("/api/account/email-change/request", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ new_email: finalNewEmail }),
          })
        ).status,
        200,
      );

      const staleMsg = await waitForMailpitMessage(
        staleNewEmail,
        "Confirm your new Gateward email address",
      );
      const staleToken = String(staleMsg.Text ?? "").match(
        /\/verify-email#([A-Za-z0-9_-]+)/,
      )?.[1];
      assert.ok(staleToken);

      const finalMsg = await waitForMailpitMessage(
        finalNewEmail,
        "Confirm your new Gateward email address",
      );
      const finalToken = String(finalMsg.Text ?? "").match(
        /\/verify-email#([A-Za-z0-9_-]+)/,
      )?.[1];
      assert.ok(finalToken);

      // First token must be invalidated when second request was issued
      const confirmStale = await fetch(
        `${BASE_URL}/api/account/email-change/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: staleToken }),
        },
      );
      assert.equal(confirmStale.status, 400);

      const confirmFinal = await fetch(
        `${BASE_URL}/api/account/email-change/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: finalToken }),
        },
      );
      assert.equal(confirmFinal.status, 200);
      assert.equal((await confirmFinal.json()).email, finalNewEmail);

      const meAfterEmail = await userANewJar.req("/api/auth/me");
      assert.equal(meAfterEmail.status, 200);
      assert.equal(meAfterEmail.json.user.email, finalNewEmail);

      // Login with new email + existing password still works cleanly
      const reloginJar = new ClientJar("198.51.100.244");
      const saltAfter = await reloginJar.req("/api/auth/login/salt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: finalNewEmail }),
      });
      assert.equal(saltAfter.status, 200);
      const splitAfter = await deriveSplitPasswordKeys(
        newPasswordA,
        b64uDecode(saltAfter.json.kdf_salt),
      );
      assert.equal(
        (
          await reloginJar.req("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: finalNewEmail,
              auth_verifier: b64uEncode(splitAfter.authVerifier),
            }),
          })
        ).status,
        200,
      );

      // 23e. Sole-Owner Guard + Org Ownership Transfer + Personal-Only Purge on Account Delete
      const soleOwnerDelete = await userANewJar.req("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm_email: finalNewEmail }),
      });
      assert.equal(soleOwnerDelete.status, 409);
      assert.equal(soleOwnerDelete.json.code, "SOLE_ORG_OWNER");

      const transferOwnRes = await userANewJar.req(
        `/api/orgs/${orgId}/transfer-ownership`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target_member_id: memberBId }),
        },
      );
      assert.equal(transferOwnRes.status, 200);
      assert.equal(transferOwnRes.json.new_owner_user_id, userB.bundle.id);
      assert.equal(transferOwnRes.json.previous_owner_role, "admin");

      const orgGovAudit = await userB.jar.req(
        `/api/audit/governance?scope=org&org_id=${orgId}&verify=1`,
      );
      assert.equal(orgGovAudit.status, 200);
      await assertGovernanceChainValid(orgGovAudit.json.events, "org", orgId);
      assert.ok(
        orgGovAudit.json.events.some(
          (e) => e.event_type === "org.ownership_transferred",
        ),
      );

      const deleteAccountRes = await userANewJar.req("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm_email: finalNewEmail }),
      });
      assert.equal(deleteAccountRes.status, 200);

      // Verify sessions revoked, personal S3 object purged, personal room gone
      assert.equal((await userANewJar.req("/api/auth/me")).status, 401);
      await assertS3Gone(s3, personalTransferId);
      const personalRoomCheck = await pool.query(
        `SELECT id FROM exchange_rooms WHERE id = $1`,
        [personalRoomId],
      );
      assert.equal(personalRoomCheck.rowCount, 0);

      // Verify surviving org, org dropbox, and org room remain intact under userB!
      const survivingCheck = await pool.query(
        `SELECT
           (SELECT owner_id FROM organizations WHERE id = $1) AS org_owner,
           (SELECT owner_id FROM dropboxes WHERE id = $2) AS box_owner,
           (SELECT creator_user_id FROM exchange_rooms WHERE id = $3) AS room_owner`,
        [orgId, orgDropboxId, orgRoomId],
      );
      assert.equal(survivingCheck.rows[0].org_owner, userB.bundle.id);
      assert.equal(survivingCheck.rows[0].box_owner, userB.bundle.id);
      assert.equal(survivingCheck.rows[0].room_owner, userB.bundle.id);

      console.log(
        "[23/29] M13.5 Account Ergonomics, 3-Tier Password Reset Escape Hatch, Recovery Key Rotation, Email Change, Org Ownership Transfer & Personal-Only Account Deletion passed",
      );
    }

    // =========================================================================
    // 24. M14 Zero-Knowledge Client Matters & Reusable Request Templates
    // =========================================================================
    {
      const m14Suffix = `${suffix}-m14`;
      const createM14User = async (roleLabel, ip) => {
        const jar = new ClientJar(ip);
        const password = `M14Pass!2026#${roleLabel}`;
        const email = `e2e-m14-${roleLabel}-${m14Suffix}@example.com`;
        const bundle = await createAccountBundle(email, password);
        const sRes = await jar.req("/api/auth/signup", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await solvePowHeaders("auth_signup", ip)),
          },
          body: JSON.stringify({
            email: bundle.email,
            kdf_salt: b64uEncode(bundle.kdfSalt),
            auth_verifier: b64uEncode(bundle.authVerifier),
            public_key: b64uEncode(bundle.publicKey),
            encrypted_private_key: b64uEncode(bundle.encryptedPrivateKey),
            recovery_encrypted_private_key: b64uEncode(
              bundle.recoveryEncryptedPrivateKey,
            ),
            tos_accepted: true,
          }),
        });
        assert.equal(sRes.status, 201);
        bundle.id = sRes.json.user.id;
        createdUserIds.push(bundle.id);
        const privKey = await unwrapPrivateKeyWithKek(
          password,
          b64uEncode(bundle.kdfSalt),
          b64uEncode(bundle.encryptedPrivateKey),
        );
        return { jar, bundle, privKey };
      };

      const m14Owner = await createM14User("owner", "198.51.100.246");
      const m14Member = await createM14User("member", "198.51.100.247");

      assert.equal(
        (
          await m14Owner.jar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );

      const m14OrgRes = await m14Owner.jar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "M14 Advisory Partners" }),
      });
      assert.equal(m14OrgRes.status, 201);
      const m14OrgId = m14OrgRes.json.organization.id;
      createdOrgIds.push(m14OrgId);

      const m14InviteRes = await m14Owner.jar.req(
        `/api/orgs/${m14OrgId}/members`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: m14Member.bundle.email,
            role: "member",
          }),
        },
      );
      assert.equal(m14InviteRes.status, 201);
      const m14MemberRowId = m14InviteRes.json.member.id;
      assert.equal(
        (
          await m14Member.jar.req(
            `/api/orgs/${m14OrgId}/members/${m14MemberRowId}/accept`,
            { method: "POST" },
          )
        ).status,
        200,
      );

      const hkdfDeriveBits = async (ikm, salt, info, bitLen) => {
        const key = await subtle.importKey("raw", ikm, "HKDF", false, [
          "deriveBits",
        ]);
        const bits = await subtle.deriveBits(
          {
            name: "HKDF",
            hash: "SHA-256",
            salt,
            info: textEncoder.encode(info),
          },
          key,
          bitLen,
        );
        return new Uint8Array(bits);
      };
      const hkdfDeriveAes = async (ikm, salt, info) => {
        const key = await subtle.importKey("raw", ikm, "HKDF", false, [
          "deriveKey",
        ]);
        return subtle.deriveKey(
          {
            name: "HKDF",
            hash: "SHA-256",
            salt,
            info: textEncoder.encode(info),
          },
          key,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        );
      };

      // 24a. Create X25519 Zero-Knowledge Org Matter wrapped for both owner & member
      const m14MatterId = webcrypto.randomUUID();
      const matterKey = webcrypto.getRandomValues(new Uint8Array(32));
      const matterMetaKey = await hkdfDeriveAes(
        matterKey,
        textEncoder.encode(m14MatterId),
        "gateward-v1-matter-meta",
      );
      const secretMatterTitle = "TopSecret M14 Client Matter";
      const secretMatterRef = "TAX-2026-M14";
      const encMatterMeta = await encryptAesGcm(
        matterMetaKey,
        textEncoder.encode(
          JSON.stringify({
            version: 1,
            title: secretMatterTitle,
            clientRef: secretMatterRef,
            notes: "K-1 audit vault",
          }),
        ),
        textEncoder.encode(`gateward-v1-matter-meta:${m14MatterId}`),
      );
      const ownerMatterWrap = await wrapMtkWithInfo(
        matterKey,
        m14Owner.bundle.publicKey,
        m14MatterId,
        "gateward-v1-matter-key-wrap",
        `${m14MatterId}:${m14Owner.bundle.id}`,
      );
      const memberMatterWrap = await wrapMtkWithInfo(
        matterKey,
        m14Member.bundle.publicKey,
        m14MatterId,
        "gateward-v1-matter-key-wrap",
        `${m14MatterId}:${m14Member.bundle.id}`,
      );

      const createMatterRes = await m14Owner.jar.req("/api/matters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matter_id: m14MatterId,
          organization_id: m14OrgId,
          encrypted_matter_meta: b64uEncode(encMatterMeta),
          recipient_envelopes: [
            {
              user_id: m14Owner.bundle.id,
              recipient_key_version: 1,
              ephemeral_public_key: b64uEncode(ownerMatterWrap.ephemeralPublicKey),
              wrapped_matter_key: b64uEncode(ownerMatterWrap.wrappedMtk),
            },
            {
              user_id: m14Member.bundle.id,
              recipient_key_version: 1,
              ephemeral_public_key: b64uEncode(memberMatterWrap.ephemeralPublicKey),
              wrapped_matter_key: b64uEncode(memberMatterWrap.wrappedMtk),
            },
          ],
        }),
      });
      assert.equal(createMatterRes.status, 201);

      // Verify zero plaintext client title or ref in Postgres + member X25519 unwrap
      const rawMatterDb = await pool.query(
        `SELECT encrypted_matter_meta FROM matters WHERE id = $1`,
        [m14MatterId],
      );
      const dbMetaText = Buffer.from(
        rawMatterDb.rows[0].encrypted_matter_meta,
      ).toString("utf8");
      assert.ok(!dbMetaText.includes(secretMatterTitle));
      assert.ok(!dbMetaText.includes(secretMatterRef));

      const memberMattersList = await m14Member.jar.req("/api/matters");
      assert.equal(memberMattersList.status, 200);
      const memberMatterEntry = memberMattersList.json.matters.find(
        (m) => m.id === m14MatterId,
      );
      assert.ok(memberMatterEntry?.key_envelope);
      const unwrappedMemberMatterKey = await unwrapMtkWithInfo(
        b64uDecode(memberMatterEntry.key_envelope.wrapped_matter_key),
        b64uDecode(memberMatterEntry.key_envelope.ephemeral_public_key),
        m14Member.privKey,
        m14MatterId,
        "gateward-v1-matter-key-wrap",
        `${m14MatterId}:${m14Member.bundle.id}`,
      );
      const memberMetaAesKey = await hkdfDeriveAes(
        unwrappedMemberMatterKey,
        textEncoder.encode(m14MatterId),
        "gateward-v1-matter-meta",
      );
      const decryptedMatterMetaJson = JSON.parse(
        textDecoder.decode(
          await decryptAesGcm(
            memberMetaAesKey,
            b64uDecode(memberMatterEntry.encrypted_matter_meta),
            textEncoder.encode(`gateward-v1-matter-meta:${m14MatterId}`),
          ),
        ),
      );
      assert.equal(decryptedMatterMetaJson.title, secretMatterTitle);
      assert.equal(decryptedMatterMetaJson.clientRef, secretMatterRef);

      // 24b. Create org Request Template & verify cross-scope transfer rejection
      const tplRes = await m14Owner.jar.req("/api/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization_id: m14OrgId,
          name: "M14 Tax Intake Blueprint",
          category: "tax",
          target_kind: "dropbox",
          default_ttl_seconds: 604800,
          max_submissions: 10,
          intake_schema: [
            { key: "entity", label: "Entity Name", kind: "text", required: true },
          ],
        }),
      });
      assert.equal(tplRes.status, 201);
      const listTplRes = await m14Member.jar.req("/api/templates?kind=dropbox");
      assert.equal(listTplRes.status, 200);
      assert.ok(
        listTplRes.json.templates.some((t) => t.id === tplRes.json.template.id),
      );

      const crossScopeReject = await m14Owner.jar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 32,
          ttl_seconds: 3600,
          matter_id: m14MatterId,
          organization_id: null,
        }),
      });
      assert.equal(crossScopeReject.status, 400);

      // 24c. Attach outbound transfer + org dropbox + inbound dropbox submission + exchange room
      const m14TxInit = await m14Owner.jar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 32,
          ttl_seconds: 3600,
          matter_id: m14MatterId,
          organization_id: m14OrgId,
        }),
      });
      assert.equal(m14TxInit.status, 201);
      const m14TransferId = m14TxInit.json.transfer_uuid;
      createdTransferIds.push(m14TransferId);
      const putTxRes = await fetch(m14TxInit.json.upload_urls[0], {
        method: "PUT",
        body: new Uint8Array(32 + 28),
      });
      assert.equal(putTxRes.status, 200);
      const m14TxComplete = await m14Owner.jar.req(
        `/api/transfers/${m14TransferId}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            encrypted_metadata: b64uEncode(new Uint8Array(32)),
          }),
        },
      );
      assert.equal(m14TxComplete.status, 200);

      const m14BoxRes = await m14Owner.jar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "M14 Client Upload Portal",
          organization_id: m14OrgId,
          matter_id: m14MatterId,
          max_size_bytes: 1024 * 1024,
          max_submissions: 5,
          ttl_seconds: 86400,
        }),
      });
      assert.equal(m14BoxRes.status, 201);
      const m14BoxId = m14BoxRes.json.dropbox.id;
      assert.equal(m14BoxRes.json.dropbox.matterId, m14MatterId);
      createdDropboxIds.push(m14BoxId);

      // Anonymous inbound dropbox upload inherits dropbox.matter_id automatically
      const m14InboundInitRes = await fetch(
        `${BASE_URL}/api/dropboxes/${m14BoxId}/init`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.248",
            ...(await solvePowHeaders("dropbox_init", "198.51.100.248")),
          },
          body: JSON.stringify({
            chunk_count: 1,
            total_size_bytes: 32,
            ttl_seconds: 86400,
          }),
        },
      );
      assert.equal(m14InboundInitRes.status, 201);
      const m14InboundInit = await m14InboundInitRes.json();
      const m14InboundId = m14InboundInit.transfer_uuid;
      createdTransferIds.push(m14InboundId);
      assert.equal(
        (
          await fetch(m14InboundInit.upload_urls[0], {
            method: "PUT",
            body: new Uint8Array(32 + 28),
          })
        ).status,
        200,
      );
      const m14InboundEnv = await wrapMtkForMember(
        webcrypto.getRandomValues(new Uint8Array(32)),
        m14Owner.bundle.publicKey,
        m14InboundId,
        m14Owner.bundle.id,
      );
      assert.equal(
        (
          await fetch(`${BASE_URL}/api/dropboxes/${m14BoxId}/complete`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "198.51.100.248",
            },
            body: JSON.stringify({
              transfer_uuid: m14InboundId,
              encrypted_metadata: b64uEncode(new Uint8Array(32)),
              recipient_envelopes: [
                {
                  user_id: m14Owner.bundle.id,
                  recipient_key_version: 1,
                  ephemeral_public_key: b64uEncode(m14InboundEnv.ephemeralPublicKey),
                  wrapped_mtk: b64uEncode(m14InboundEnv.wrappedMtk),
                },
              ],
            }),
          })
        ).status,
        200,
      );

      const inheritedMatterCheck = await pool.query(
        `SELECT matter_id FROM transfers WHERE id = $1`,
        [m14InboundId],
      );
      assert.equal(inheritedMatterCheck.rows[0].matter_id, m14MatterId);

      // Attach an Exchange Room to m14MatterId
      const m14RoomId = webcrypto.randomUUID();
      createdRoomIds.push(m14RoomId);
      const m14RoomKey = webcrypto.getRandomValues(new Uint8Array(32));
      const m14RoomAuthVerifier = await hkdfDeriveBits(
        m14RoomKey,
        textEncoder.encode(m14RoomId),
        "gateward-v1-room-auth",
        256,
      );
      const m14RoomMetaKey = await hkdfDeriveAes(
        m14RoomKey,
        textEncoder.encode(m14RoomId),
        "gateward-v1-room-meta",
      );
      const m14RoomMetaEnc = await encryptAesGcm(
        m14RoomMetaKey,
        textEncoder.encode(JSON.stringify({ version: 1, title: "M14 Deal Room" })),
        textEncoder.encode(`gateward-v1-room-meta:${m14RoomId}`),
      );
      const m14RoomWrap = await wrapMtkWithInfo(
        m14RoomKey,
        m14Owner.bundle.publicKey,
        m14RoomId,
        "gateward-v1-room-key-wrap",
        `${m14RoomId}:${m14Owner.bundle.id}`,
      );
      const m14RoomRes = await m14Owner.jar.req("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: m14RoomId,
          organization_id: m14OrgId,
          matter_id: m14MatterId,
          encrypted_room_meta: b64uEncode(m14RoomMetaEnc),
          access_verifier: b64uEncode(m14RoomAuthVerifier),
          ttl_seconds: 86400,
          recipient_envelopes: [
            {
              user_id: m14Owner.bundle.id,
              recipient_key_version: 1,
              ephemeral_public_key: b64uEncode(m14RoomWrap.ephemeralPublicKey),
              wrapped_room_key: b64uEncode(m14RoomWrap.wrappedMtk),
            },
          ],
        }),
      });
      assert.equal(m14RoomRes.status, 201);
      assert.equal(m14RoomRes.json.room.matter_id, m14MatterId);

      // 24d. One-Click Close & Shred + row-locked idempotent retry + S3/DB verification
      const burnRes1 = await m14Owner.jar.req(
        `/api/matters/${m14MatterId}/close-burn`,
        { method: "POST" },
      );
      assert.equal(burnRes1.status, 200);
      assert.equal(burnRes1.json.already_burned, false);
      assert.equal(burnRes1.json.purged_transfers, 2);
      assert.equal(burnRes1.json.closed_dropboxes, 1);
      assert.equal(burnRes1.json.burned_rooms, 1);

      const burnRes2 = await m14Owner.jar.req(
        `/api/matters/${m14MatterId}/close-burn`,
        { method: "POST" },
      );
      assert.equal(burnRes2.status, 200);
      assert.equal(burnRes2.json.already_burned, true);

      await assertS3Gone(s3, m14TransferId);
      await assertS3Gone(s3, m14InboundId);

      const dbShredCheck = await pool.query(
        `SELECT
           (SELECT status FROM matters WHERE id = $1) AS matter_status,
           (SELECT status FROM transfers WHERE id = $2) AS tx_status,
           (SELECT status FROM transfers WHERE id = $3) AS inbound_status,
           (SELECT status FROM dropboxes WHERE id = $4) AS box_status,
           (SELECT status FROM exchange_rooms WHERE id = $5) AS room_status`,
        [m14MatterId, m14TransferId, m14InboundId, m14BoxId, m14RoomId],
      );
      assert.equal(dbShredCheck.rows[0].matter_status, "burned");
      assert.equal(dbShredCheck.rows[0].tx_status, "burned");
      assert.equal(dbShredCheck.rows[0].inbound_status, "burned");
      assert.equal(dbShredCheck.rows[0].box_status, "closed");
      assert.equal(dbShredCheck.rows[0].room_status, "burned");

      const m14AuditRes = await m14Owner.jar.req(
        `/api/audit/governance?scope=org&org_id=${m14OrgId}&verify=1`,
      );
      assert.equal(m14AuditRes.status, 200);
      await assertGovernanceChainValid(
        m14AuditRes.json.events,
        "org",
        m14OrgId,
      );
      const matterCreatedEvents = m14AuditRes.json.events.filter(
        (e) => e.event_type === "matter.created" && e.target_id === m14MatterId,
      );
      const matterBurnedEvents = m14AuditRes.json.events.filter(
        (e) => e.event_type === "matter.burned" && e.target_id === m14MatterId,
      );
      assert.equal(matterCreatedEvents.length, 1);
      assert.equal(matterBurnedEvents.length, 1);

      console.log(
        "[24/29] M14 Zero-Knowledge Client Matters, Request Templates, Inbound Matter Inheritance & Idempotent Close & Shred passed",
      );
    }

    // =========================================================================
    // 25. M15 Firm Portal (/p/[slug] & Custom Domain Root), Client Attestation & Expiry Reminders
    // =========================================================================
    {
      const m15Suffix = `${suffix}-m15`;
      const m15Jar = new ClientJar("198.51.100.250");
      const m15Pass = "M15Pass!2026#Firm";
      const m15Email = `e2e-m15-owner-${m15Suffix}@example.com`;
      const m15Bundle = await createAccountBundle(m15Email, m15Pass);
      const m15SignupRes = await m15Jar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", "198.51.100.250")),
        },
        body: JSON.stringify({
          email: m15Bundle.email,
          kdf_salt: b64uEncode(m15Bundle.kdfSalt),
          auth_verifier: b64uEncode(m15Bundle.authVerifier),
          public_key: b64uEncode(m15Bundle.publicKey),
          encrypted_private_key: b64uEncode(m15Bundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m15Bundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m15SignupRes.status, 201);
      m15Bundle.id = m15SignupRes.json.user.id;
      createdUserIds.push(m15Bundle.id);

      assert.equal(
        (
          await m15Jar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );

      const m15OrgRes = await m15Jar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "M15 Sterling Advisory LLP" }),
      });
      assert.equal(m15OrgRes.status, 201);
      const m15OrgId = m15OrgRes.json.organization.id;
      createdOrgIds.push(m15OrgId);

      // 25a. Branded Firm Portal (/p/[slug] & Custom Domain Root)
      const reservedSlugRes = await m15Jar.req(`/api/orgs/${m15OrgId}/portal`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portal_enabled: true, portal_slug: "_tenant" }),
      });
      assert.equal(reservedSlugRes.status, 400);

      const m15Slug = `sterling-${Date.now()}`;
      const portalOnRes = await m15Jar.req(`/api/orgs/${m15OrgId}/portal`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portal_enabled: true,
          portal_slug: m15Slug,
          portal_headline: "Sterling Client Upload Desk",
          portal_description: "Zero-knowledge encrypted exchange portal.",
        }),
      });
      assert.equal(portalOnRes.status, 200);
      assert.equal(portalOnRes.json.portal.portal_enabled, true);
      assert.equal(portalOnRes.json.portal.portal_slug, m15Slug);

      const m15Host = `portal-${Date.now()}.m15sterling.example`;
      const m15DomAdd = await m15Jar.req(`/api/orgs/${m15OrgId}/domains`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostname: m15Host }),
      });
      assert.equal(m15DomAdd.status, 201);
      const m15DomVerify = await m15Jar.req(
        `/api/orgs/${m15OrgId}/domains/${m15DomAdd.json.domain.id}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dev_override_txt: m15DomAdd.json.domain.verificationToken,
          }),
        },
      );
      assert.equal(m15DomVerify.status, 200);

      const listedBoxRes = await m15Jar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "M15 Listed Client Intake",
          organization_id: m15OrgId,
          listed_on_portal: true,
          max_size_bytes: 10 * 1024 * 1024,
          ttl_seconds: 86400,
        }),
      });
      assert.equal(listedBoxRes.status, 201);
      assert.equal(listedBoxRes.json.dropbox.listedOnPortal, true);
      createdDropboxIds.push(listedBoxRes.json.dropbox.id);

      const unlistedBoxRes = await m15Jar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "M15 Private Unlisted Box",
          organization_id: m15OrgId,
          listed_on_portal: false,
          max_size_bytes: 10 * 1024 * 1024,
          ttl_seconds: 86400,
        }),
      });
      assert.equal(unlistedBoxRes.status, 201);
      assert.equal(unlistedBoxRes.json.dropbox.listedOnPortal, false);
      createdDropboxIds.push(unlistedBoxRes.json.dropbox.id);

      const publicPortalRes = await fetch(`${BASE_URL}/p/${m15Slug}`);
      assert.equal(publicPortalRes.status, 200);
      const publicPortalHtml = await publicPortalRes.text();
      assert.ok(publicPortalHtml.includes("M15 Sterling Advisory LLP"));
      assert.ok(publicPortalHtml.includes("Sterling Client Upload Desk"));
      assert.ok(publicPortalHtml.includes("M15 Listed Client Intake"));
      assert.equal(publicPortalHtml.includes("M15 Private Unlisted Box"), false);
      assert.equal(publicPortalHtml.includes(m15Email), false);

      const httpGetCustomHost = (reqPath, hostHeader) =>
        new Promise((resolve, reject) => {
          const req = http.request(
            {
              hostname: "127.0.0.1",
              port: PORT,
              path: reqPath,
              method: "GET",
              headers: { Host: hostHeader },
            },
            (res) => {
              const chunks = [];
              res.on("data", (d) => chunks.push(d));
              res.on("end", () =>
                resolve({
                  status: res.statusCode,
                  body: Buffer.concat(chunks).toString("utf8"),
                }),
              );
            },
          );
          req.on("error", reject);
          req.end();
        });

      const customRootRes = await httpGetCustomHost("/", m15Host);
      assert.equal(customRootRes.status, 200);
      assert.ok(customRootRes.body.includes("M15 Listed Client Intake"));
      assert.ok(customRootRes.body.includes(m15Host));
      assert.equal(customRootRes.body.includes("M15 Private Unlisted Box"), false);
      assert.equal(customRootRes.body.includes(m15Email), false);

      const portalOffRes = await m15Jar.req(`/api/orgs/${m15OrgId}/portal`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portal_enabled: false }),
      });
      assert.equal(portalOffRes.status, 200);

      const disabledSlugRes = await fetch(`${BASE_URL}/p/${m15Slug}`);
      assert.equal(disabledSlugRes.status, 404);

      const holdingRootRes = await httpGetCustomHost("/", m15Host);
      assert.equal(holdingRootRes.status, 200);
      assert.ok(
        holdingRootRes.body.includes(
          "This private portal uses direct encrypted invitations.",
        ),
      );
      assert.equal(holdingRootRes.body.includes("M15 Listed Client Intake"), false);

      // 25b. Cryptographic Client Attestation on Burn-After-Viewing Transfer
      const attestPlain = textEncoder.encode("M15 confidential audit packet");
      const attestInitRes = await m15Jar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: attestPlain.byteLength,
          ttl_seconds: 86400,
          burn_after_view: true,
          require_attestation: true,
          organization_id: m15OrgId,
        }),
      });
      assert.equal(attestInitRes.status, 201);
      const m15AttestTxId = attestInitRes.json.transfer_uuid;
      createdTransferIds.push(m15AttestTxId);

      assert.equal(
        (
          await fetch(attestInitRes.json.upload_urls[0], {
            method: "PUT",
            body: new Uint8Array(attestPlain.byteLength + 28),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await m15Jar.req(`/api/transfers/${m15AttestTxId}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              encrypted_metadata: b64uEncode(new Uint8Array(32)),
            }),
          })
        ).status,
        200,
      );

      const m15RevealJar = new ClientJar("198.51.100.251");
      const attestRevealRes = await m15RevealJar.req(
        `/api/transfers/${m15AttestTxId}/reveal`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );
      assert.equal(attestRevealRes.status, 200);
      assert.equal(attestRevealRes.json.require_attestation, true);
      assert.equal(attestRevealRes.json.attestation_submitted, false);
      assert.ok(attestRevealRes.json.attest_token);

      const digestHex = Buffer.from(
        await subtle.digest("SHA-256", attestPlain),
      ).toString("hex");
      const attestPost1 = await m15RevealJar.req(
        `/api/transfers/${m15AttestTxId}/attest`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            attest_token: attestRevealRes.json.attest_token,
            payload_sha256_hex: digestHex,
            signer_label: "M15 External Reviewer",
          }),
        },
      );
      assert.equal(attestPost1.status, 201);
      assert.equal(attestPost1.json.already_attested, false);
      assert.equal(attestPost1.json.attestation.algorithm, "Ed25519");
      assert.equal(
        attestPost1.json.attestation.receipt.payload_sha256_hex,
        digestHex,
      );

      // Idempotent repeat attest call returns the stored signed receipt
      const attestPost2 = await m15RevealJar.req(
        `/api/transfers/${m15AttestTxId}/attest`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            attest_token: attestRevealRes.json.attest_token,
            payload_sha256_hex: digestHex,
            signer_label: "Ignored Duplicate Label",
          }),
        },
      );
      assert.equal(attestPost2.status, 200);
      assert.equal(attestPost2.json.already_attested, true);
      assert.equal(
        attestPost2.json.attestation.signature,
        attestPost1.json.attestation.signature,
      );

      const attestFetchRes = await m15Jar.req(
        `/api/transfers/${m15AttestTxId}/attestation`,
      );
      assert.equal(attestFetchRes.status, 200);
      assert.equal(
        attestFetchRes.json.signature,
        attestPost1.json.attestation.signature,
      );

      // Offline Ed25519 signature verification & tamper rejection
      const sortJson = (val) => {
        if (Array.isArray(val)) return val.map(sortJson);
        if (val && typeof val === "object") {
          const out = {};
          for (const k of Object.keys(val).sort()) {
            if (val[k] !== undefined) out[k] = sortJson(val[k]);
          }
          return out;
        }
        return val;
      };
      const edPub = await subtle.importKey(
        "raw",
        b64uDecode(attestFetchRes.json.public_key),
        { name: "Ed25519" },
        false,
        ["verify"],
      );
      const validAttestSig = await subtle.verify(
        "Ed25519",
        edPub,
        b64uDecode(attestFetchRes.json.signature),
        textEncoder.encode(
          `${attestFetchRes.json.receipt.version}\n${JSON.stringify(sortJson(attestFetchRes.json.receipt))}`,
        ),
      );
      assert.equal(validAttestSig, true);

      const tamperedAttest = structuredClone(attestFetchRes.json.receipt);
      tamperedAttest.payload_sha256_hex = "0".repeat(64);
      const badAttestSig = await subtle.verify(
        "Ed25519",
        edPub,
        b64uDecode(attestFetchRes.json.signature),
        textEncoder.encode(
          `${tamperedAttest.version}\n${JSON.stringify(sortJson(tamperedAttest))}`,
        ),
      );
      assert.equal(badAttestSig, false);

      // 25c. Automated Expiry Reminders (zero PII in background_jobs + Mailpit + scrubbing)
      await clearMailpitMessages();
      const m15RemEmail = `e2e-m15-reminder-${m15Suffix}@example.com`;
      const remInitRes = await m15Jar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 32,
          ttl_seconds: 86400,
          organization_id: m15OrgId,
          reminder_offset_hours: 6,
          reminder_email: m15RemEmail,
        }),
      });
      assert.equal(remInitRes.status, 201);
      const m15RemTxId = remInitRes.json.transfer_uuid;
      createdTransferIds.push(m15RemTxId);

      assert.equal(
        (
          await fetch(remInitRes.json.upload_urls[0], {
            method: "PUT",
            body: new Uint8Array(32 + 28),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await m15Jar.req(`/api/transfers/${m15RemTxId}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              encrypted_metadata: b64uEncode(new Uint8Array(32)),
            }),
          })
        ).status,
        200,
      );

      const remJobDb = await pool.query(
        `SELECT id, payload_json
         FROM background_jobs
         WHERE job_type = 'reminder.send'
           AND payload_json->>'target_id' = $1
         LIMIT 1`,
        [m15RemTxId],
      );
      assert.equal(remJobDb.rows.length, 1);
      const remJobRow = remJobDb.rows[0];
      createdJobIds.push(remJobRow.id);
      assert.deepEqual(
        Object.keys(remJobRow.payload_json).sort(),
        ["target_id", "target_kind"],
      );
      assert.equal(JSON.stringify(remJobRow.payload_json).includes(m15RemEmail), false);

      await pool.query(
        `UPDATE background_jobs
         SET run_at = NOW() - INTERVAL '1 minute'
         WHERE id = $1`,
        [remJobRow.id],
      );

      const remRunRes = await fetch(`${BASE_URL}/api/internal/jobs/run`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${CRON_SECRET}`,
        },
        body: JSON.stringify({ job_types: ["reminder.send"] }),
      });
      assert.equal(remRunRes.status, 200);
      const remRunJson = await remRunRes.json();
      assert.ok(remRunJson.completed >= 1);

      const remMail = await waitForMailpitMessage(m15RemEmail, "Reminder");
      const remBodyText = `${remMail.HTML ?? ""}\n${remMail.Text ?? ""}`;
      assert.ok(remBodyText.includes(`/d/${m15RemTxId}`));
      assert.equal(remBodyText.includes(`#${m15RemTxId}`), false);

      const remTxDb = await pool.query(
        `SELECT reminder_email, reminder_sent_at, reminder_scrubbed_at
         FROM transfers
         WHERE id = $1`,
        [m15RemTxId],
      );
      assert.equal(remTxDb.rows[0].reminder_email, null);
      assert.ok(remTxDb.rows[0].reminder_sent_at);
      assert.ok(remTxDb.rows[0].reminder_scrubbed_at);

      // Reveal before reminder runs must immediately scrub reminder_email without emailing
      const m15ScrubEmail = `e2e-m15-scrub-${m15Suffix}@example.com`;
      const scrubInitRes = await m15Jar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 32,
          ttl_seconds: 86400,
          organization_id: m15OrgId,
          reminder_offset_hours: 6,
          reminder_email: m15ScrubEmail,
        }),
      });
      assert.equal(scrubInitRes.status, 201);
      const m15ScrubTxId = scrubInitRes.json.transfer_uuid;
      createdTransferIds.push(m15ScrubTxId);
      assert.equal(
        (
          await fetch(scrubInitRes.json.upload_urls[0], {
            method: "PUT",
            body: new Uint8Array(32 + 28),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await m15Jar.req(`/api/transfers/${m15ScrubTxId}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              encrypted_metadata: b64uEncode(new Uint8Array(32)),
            }),
          })
        ).status,
        200,
      );
      const scrubJobDb = await pool.query(
        `SELECT id FROM background_jobs
         WHERE job_type = 'reminder.send'
           AND payload_json->>'target_id' = $1
         LIMIT 1`,
        [m15ScrubTxId],
      );
      if (scrubJobDb.rows[0]?.id) {
        createdJobIds.push(scrubJobDb.rows[0].id);
      }

      const scrubReveal = await m15RevealJar.req(
        `/api/transfers/${m15ScrubTxId}/reveal`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );
      assert.equal(scrubReveal.status, 200);
      const scrubbedRow = await pool.query(
        `SELECT reminder_email, reminder_sent_at, reminder_scrubbed_at
         FROM transfers WHERE id = $1`,
        [m15ScrubTxId],
      );
      assert.equal(scrubbedRow.rows[0].reminder_email, null);
      assert.equal(scrubbedRow.rows[0].reminder_sent_at, null);
      assert.ok(scrubbedRow.rows[0].reminder_scrubbed_at);

      const m15OrgAuditRes = await m15Jar.req(
        `/api/audit/governance?scope=org&org_id=${m15OrgId}&verify=1`,
      );
      assert.equal(m15OrgAuditRes.status, 200);
      await assertGovernanceChainValid(
        m15OrgAuditRes.json.events,
        "org",
        m15OrgId,
      );
      const m15OrgEventTypes = new Set(
        m15OrgAuditRes.json.events.map((e) => e.event_type),
      );
      assert.ok(m15OrgEventTypes.has("portal.updated"));

      const m15UserAuditRes = await m15Jar.req(
        `/api/audit/governance?scope=user&verify=1`,
      );
      assert.equal(m15UserAuditRes.status, 200);
      await assertGovernanceChainValid(
        m15UserAuditRes.json.events,
        "user",
        m15Bundle.id,
      );
      const m15UserEventTypes = new Set(
        m15UserAuditRes.json.events.map((e) => e.event_type),
      );
      assert.ok(m15UserEventTypes.has("transfer.attested"));
      assert.ok(m15UserEventTypes.has("reminder.sent"));

      console.log(
        "[25/29] M15 Branded Firm Portal (/p/[slug] & Custom Domain Root), Cryptographic Attestation & Automated Expiry Reminders passed",
      );
    }

    // =========================================================================
    // 26. M16 Bulk Client Dispatch: Plan Caps, Concurrent Locking, Independent Split-Key Dispatch, Revoke & Burn Remaining, Dropbox Invites & Policy Enforcement
    // =========================================================================
    {
      await clearMailpitMessages();
      const m16Suffix = `${suffix}-m16`;
      const m16FreeJar = new ClientJar("198.51.100.251");
      const m16FreeBundle = await createAccountBundle(
        `e2e-m16-free-${m16Suffix}@example.com`,
        "M16FreePass!2026#",
      );
      const m16FreeSignup = await m16FreeJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", "198.51.100.251")),
        },
        body: JSON.stringify({
          email: m16FreeBundle.email,
          kdf_salt: b64uEncode(m16FreeBundle.kdfSalt),
          auth_verifier: b64uEncode(m16FreeBundle.authVerifier),
          public_key: b64uEncode(m16FreeBundle.publicKey),
          encrypted_private_key: b64uEncode(m16FreeBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m16FreeBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m16FreeSignup.status, 201);
      m16FreeBundle.id = m16FreeSignup.json.user.id;
      createdUserIds.push(m16FreeBundle.id);

      // Free tier cap is 5 recipients per batch
      const freeOverCap = await m16FreeJar.req("/api/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "transfer",
          recipient_count: 6,
        }),
      });
      assert.equal(freeOverCap.status, 403);
      assert.equal(freeOverCap.json.error, "PLAN_UPGRADE_REQUIRED");
      assert.equal(freeOverCap.json.code, "MAX_BATCH_RECIPIENTS");

      // Team sender setup
      const m16TeamJar = new ClientJar("198.51.100.252");
      const m16TeamPass = "M16TeamPass!2026#";
      const m16TeamBundle = await createAccountBundle(
        `e2e-m16-team-${m16Suffix}@example.com`,
        m16TeamPass,
      );
      const m16TeamSignup = await m16TeamJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", "198.51.100.252")),
        },
        body: JSON.stringify({
          email: m16TeamBundle.email,
          kdf_salt: b64uEncode(m16TeamBundle.kdfSalt),
          auth_verifier: b64uEncode(m16TeamBundle.authVerifier),
          public_key: b64uEncode(m16TeamBundle.publicKey),
          encrypted_private_key: b64uEncode(m16TeamBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m16TeamBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m16TeamSignup.status, 201);
      m16TeamBundle.id = m16TeamSignup.json.user.id;
      createdUserIds.push(m16TeamBundle.id);

      assert.equal(
        (
          await m16TeamJar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );

      // Derive Team sender's KEK to encrypt private batch label
      const { kek: m16TeamKek } = await deriveSplitPasswordKeys(
        m16TeamPass,
        m16TeamBundle.kdfSalt,
      );
      const batchUuid = webcrypto.randomUUID();
      const encryptedBatchLabelBytes = await encryptAesGcm(
        m16TeamKek,
        textEncoder.encode(
          JSON.stringify({ version: 1, label: "Q4 Bulk K-1 Wave", tags: [] }),
        ),
        textEncoder.encode(
          `gateward-v1-batch-label|${batchUuid}|${m16TeamBundle.id}`,
        ),
      );

      const batchCreateRes = await m16TeamJar.req("/api/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: batchUuid,
          mode: "transfer",
          recipient_count: 3,
          encrypted_batch_label: b64uEncode(encryptedBatchLabelBytes),
        }),
      });
      assert.equal(batchCreateRes.status, 201);
      assert.equal(batchCreateRes.json.batch.id, batchUuid);
      createdBatchIds.push(batchUuid);

      // Dispatch 3 independent Split-Key transfers concurrently
      const recipientPayloads = [
        { email: `client1-${m16Suffix}@example.com`, secret: "M16-Bulk-Secret-Row-1" },
        { email: `client2-${m16Suffix}@example.com`, secret: "M16-Bulk-Secret-Row-2" },
        { email: `client3-${m16Suffix}@example.com`, secret: "M16-Bulk-Secret-Row-3" },
      ];

      const dispatchedRows = await Promise.all(
        recipientPayloads.map(async (item) => {
          const keyA = webcrypto.getRandomValues(new Uint8Array(32));
          const keyB = webcrypto.getRandomValues(new Uint8Array(32));
          const payloadBytes = textEncoder.encode(item.secret);

          const initRes = await m16TeamJar.req("/api/transfers/init", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              batch_id: batchUuid,
              chunk_count: 1,
              total_size_bytes: payloadBytes.byteLength,
              ttl_seconds: 86400,
              burn_after_view: false,
              delivery_mode: "split_key_email",
              server_key_share: b64uEncode(keyB),
              recipient_email: item.email,
            }),
          });
          assert.equal(initRes.status, 201);
          const tid = initRes.json.transfer_uuid;
          createdTransferIds.push(tid);

          const keys = await deriveTransferKeys(keyA, tid, undefined, keyB);
          const metaBlob = await encryptAesGcm(
            keys.metadataKey,
            textEncoder.encode(
              JSON.stringify({
                version: 1,
                kind: "secret",
                mimeType: "text/plain; charset=utf-8",
                originalSizeBytes: payloadBytes.byteLength,
                chunkCount: 1,
                chunkSizeBytes: 5 * 1024 * 1024,
              }),
            ),
            textEncoder.encode(tid),
          );
          const chunkBlob = await encryptAesGcm(
            keys.payloadKey,
            payloadBytes,
            buildChunkAad(tid, 0, true),
          );
          assert.equal(
            (
              await fetch(initRes.json.upload_urls[0], {
                method: "PUT",
                headers: { "Content-Type": "application/octet-stream" },
                body: chunkBlob,
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await m16TeamJar.req(`/api/transfers/${tid}/complete`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ encrypted_metadata: b64uEncode(metaBlob) }),
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await m16TeamJar.req(`/api/transfers/${tid}/send-email`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  recipient_email: item.email,
                  key_a: b64uEncode(keyA),
                }),
              })
            ).status,
            200,
          );
          return { ...item, tid, keyA, keyB };
        }),
      );

      // 4th attempt past recipient_count (3) must be rejected with 409 BATCH_CAPACITY_REACHED
      const overCapInit = await m16TeamJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batch_id: batchUuid,
          chunk_count: 1,
          total_size_bytes: 16,
          ttl_seconds: 86400,
          burn_after_view: false,
          delivery_mode: "split_key_email",
          server_key_share: b64uEncode(webcrypto.getRandomValues(new Uint8Array(32))),
          recipient_email: `extra-${m16Suffix}@example.com`,
        }),
      });
      assert.equal(overCapInit.status, 409);
      assert.equal(overCapInit.json.code, "BATCH_CAPACITY_REACHED");

      // Check GET /api/batches & GET /api/batches/[id]
      const listBatchesRes = await m16TeamJar.req("/api/batches");
      assert.equal(listBatchesRes.status, 200);
      const foundBatch = listBatchesRes.json.batches.find((b) => b.id === batchUuid);
      assert.ok(foundBatch);
      assert.equal(foundBatch.dispatchedCount, 3);
      assert.equal(foundBatch.counts.active, 3);
      assert.equal(
        foundBatch.encryptedBatchLabel,
        b64uEncode(encryptedBatchLabelBytes),
      );

      // Recipient #1 verifies OTP, reveals KeyB, and decrypts their independent payload
      const row1 = dispatchedRows[0];
      const row2 = dispatchedRows[1];
      const row3 = dispatchedRows[2];
      const handoff1 = await waitForMailpitMessage(row1.email, "Encrypted handoff");
      const keyAMatch1 = String(handoff1.Text ?? "").match(
        new RegExp(`/d/${row1.tid}#([A-Za-z0-9_-]+)`),
      );
      assert.ok(keyAMatch1 && keyAMatch1[1] === b64uEncode(row1.keyA));

      const r1Jar = new ClientJar("198.51.100.253");
      assert.equal(
        (
          await r1Jar.req(`/api/transfers/${row1.tid}/otp/request`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(await solvePowHeaders("otp_request", r1Jar.forwardedIp)),
            },
            body: JSON.stringify({ email: row1.email }),
          })
        ).status,
        200,
      );
      const otpMail1 = await waitForMailpitMessage(row1.email, "verification code");
      const otp1 = String(otpMail1.Text ?? "").match(/\b(\d{6})\b/)?.[1];
      assert.ok(otp1);

      const r1Reveal = await r1Jar.req(`/api/transfers/${row1.tid}/reveal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otp_code: otp1 }),
      });
      assert.equal(r1Reveal.status, 200);
      const r1Cipher = new Uint8Array(
        await (await fetch(r1Reveal.json.download_urls[0])).arrayBuffer(),
      );
      const r1Keys = await deriveTransferKeys(
        row1.keyA,
        row1.tid,
        undefined,
        b64uDecode(r1Reveal.json.server_key_share),
      );
      const r1Plain = await decryptAesGcm(
        r1Keys.payloadKey,
        r1Cipher,
        buildChunkAad(row1.tid, 0, true),
      );
      assert.equal(textDecoder.decode(r1Plain), row1.secret);

      // Verify Recipient #2's MTK cannot decrypt Recipient #1's ciphertext
      const wrongKeys = await deriveTransferKeys(
        row2.keyA,
        row1.tid,
        undefined,
        b64uDecode(r1Reveal.json.server_key_share),
      );
      await assert.rejects(() =>
        decryptAesGcm(wrongKeys.payloadKey, r1Cipher, buildChunkAad(row1.tid, 0, true)),
      );

      // Sender revokes batch -> burns unviewed row2 & row3 while preserving viewed row1
      const revokeRes = await m16TeamJar.req(`/api/batches/${batchUuid}/revoke`, {
        method: "POST",
      });
      assert.equal(revokeRes.status, 200);
      assert.equal(revokeRes.json.already_revoked, false);
      assert.equal(revokeRes.json.burned_transfers, 2);

      // Idempotent repeat revoke
      const revokeRepeat = await m16TeamJar.req(`/api/batches/${batchUuid}/revoke`, {
        method: "POST",
      });
      assert.equal(revokeRepeat.status, 200);
      assert.equal(revokeRepeat.json.already_revoked, true);
      assert.equal(revokeRepeat.json.burned_transfers, 0);

      await assertS3Gone(s3, row2.tid);
      await assertS3Gone(s3, row3.tid);

      const batchDetailAfter = await m16TeamJar.req(`/api/batches/${batchUuid}`);
      assert.equal(batchDetailAfter.status, 200);
      assert.equal(batchDetailAfter.json.batch.status, "revoked");
      assert.equal(batchDetailAfter.json.batch.counts.viewed, 1);
      assert.equal(batchDetailAfter.json.batch.counts.burned, 2);

      // Org Policy allowedRecipientDomains + dropbox_invite batch flow
      const m16OrgRes = await m16TeamJar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "M16 Dispatch Advisory" }),
      });
      assert.equal(m16OrgRes.status, 201);
      const m16OrgId = m16OrgRes.json.organization.id;
      createdOrgIds.push(m16OrgId);

      assert.equal(
        (
          await m16TeamJar.req(`/api/orgs/${m16OrgId}/policies`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              require_pin: false,
              require_split_key_email: false,
              force_burn_after_view: false,
              max_ttl_seconds: 604800,
              allowed_recipient_domains: ["allowed.test"],
            }),
          })
        ).status,
        200,
      );

      const boxBatchId = webcrypto.randomUUID();
      const boxBatchCreate = await m16TeamJar.req("/api/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: boxBatchId,
          mode: "dropbox_invite",
          recipient_count: 2,
          organization_id: m16OrgId,
        }),
      });
      assert.equal(boxBatchCreate.status, 201);
      createdBatchIds.push(boxBatchId);

      const perClientBoxRes = await m16TeamJar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batch_id: boxBatchId,
          title: "Client Engagement Upload",
          organization_id: m16OrgId,
          max_size_bytes: 50 * 1024 * 1024,
          max_submissions: 5,
          ttl_seconds: 86400,
        }),
      });
      assert.equal(perClientBoxRes.status, 201);
      const perClientBoxId = perClientBoxRes.json.dropbox.id;
      createdDropboxIds.push(perClientBoxId);

      // Blocked domain must fail with 403 ORG_POLICY_VIOLATION
      const blockedInvite = await m16TeamJar.req(`/api/batches/${boxBatchId}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient_email: `client-${m16Suffix}@other.example`,
          dropbox_id: perClientBoxId,
          custom_note: "Blocked domain check",
        }),
      });
      assert.equal(blockedInvite.status, 403);
      assert.equal(blockedInvite.json.code, "ORG_POLICY_VIOLATION");

      // Permitted domain succeeds & dispatches email
      const permittedInviteEmail = `client-${m16Suffix}@allowed.test`;
      const allowedInvite = await m16TeamJar.req(`/api/batches/${boxBatchId}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient_email: permittedInviteEmail,
          dropbox_id: perClientBoxId,
          custom_note: "Please upload signed engagement letter.",
        }),
      });
      assert.equal(allowedInvite.status, 200);
      assert.equal(allowedInvite.json.sent, true);

      const inviteMail = await waitForMailpitMessage(
        permittedInviteEmail,
        "Client Engagement Upload",
      );
      assert.ok(String(inviteMail.Text ?? "").includes(`/u/${perClientBoxId}`));

      // Revoking dropbox_invite batch closes its created per-client dropbox
      const revokeBoxBatch = await m16TeamJar.req(`/api/batches/${boxBatchId}/revoke`, {
        method: "POST",
      });
      assert.equal(revokeBoxBatch.status, 200);
      assert.equal(revokeBoxBatch.json.closed_dropboxes, 1);

      const m16UserAuditRes = await m16TeamJar.req(
        `/api/audit/governance?scope=user&verify=1`,
      );
      assert.equal(m16UserAuditRes.status, 200);
      await assertGovernanceChainValid(
        m16UserAuditRes.json.events,
        "user",
        m16TeamBundle.id,
      );
      const m16UserEventTypes = new Set(
        m16UserAuditRes.json.events.map((e) => e.event_type),
      );
      assert.ok(m16UserEventTypes.has("batch.created"));
      assert.ok(m16UserEventTypes.has("batch.revoked"));

      console.log(
        "[26/29] M16 Bulk Client Dispatch (Plan Caps, Concurrent Locking, Independent Split-Key Dispatch, Revoke & Burn Remaining, Dropbox Invites & Policy Enforcement) passed",
      );
    }

    // =========================================================================
    // 27. M17 Smart Client Intake: Checklist-Style Named File Slots, Slot Locking, Replacement Flow & Non-Secret Public Endpoint
    // =========================================================================
    {
      const m17Suffix = `${suffix}-m17`;
      const m17OwnerJar = new ClientJar("198.51.100.254");
      const m17OwnerBundle = await createAccountBundle(
        `e2e-m17-owner-${m17Suffix}@example.com`,
        "M17OwnerPass!2026#",
      );
      const m17SignupRes = await m17OwnerJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", "198.51.100.254")),
        },
        body: JSON.stringify({
          email: m17OwnerBundle.email,
          kdf_salt: b64uEncode(m17OwnerBundle.kdfSalt),
          auth_verifier: b64uEncode(m17OwnerBundle.authVerifier),
          public_key: b64uEncode(m17OwnerBundle.publicKey),
          encrypted_private_key: b64uEncode(m17OwnerBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m17OwnerBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m17SignupRes.status, 201);
      m17OwnerBundle.id = m17SignupRes.json.user.id;
      createdUserIds.push(m17OwnerBundle.id);

      assert.equal(
        (
          await m17OwnerJar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );

      // Create dropbox with max_submissions = 2 and 2 checklist slots
      const m17BoxRes = await m17OwnerJar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "M17 Tax Checklist Intake",
          max_size_bytes: 50 * 1024 * 1024,
          max_submissions: 2,
          ttl_seconds: 86400,
          checklist_slots: [
            {
              slot_key: "w2_form",
              label: "W-2 Income Statement",
              description: "Upload PDF or clear photo",
              required: true,
            },
            {
              slot_key: "signed_letter",
              label: "Signed Engagement Letter",
              description: "Signed final page required",
              required: true,
            },
          ],
        }),
      });
      assert.equal(m17BoxRes.status, 201);
      const m17DropboxId = m17BoxRes.json.dropbox.id;
      createdDropboxIds.push(m17DropboxId);
      assert.equal(m17BoxRes.json.dropbox.checklistSlots.length, 2);

      // Public metadata exposes slots as 'pending' and never exposes latest_transfer_id or filenames
      const pubInitial = await fetch(
        `${BASE_URL}/api/dropboxes/${m17DropboxId}/public`,
      );
      assert.equal(pubInitial.status, 200);
      const pubInitJson = await pubInitial.json();
      assert.equal(pubInitJson.accepts_new_submissions, true);
      assert.equal(pubInitJson.checklist_slots.length, 2);
      const slot1 = pubInitJson.checklist_slots[0];
      const slot2 = pubInitJson.checklist_slots[1];
      assert.equal(slot1.slot_key, "w2_form");
      assert.equal(slot1.status, "pending");
      assert.equal(slot1.latest_transfer_id, undefined);
      assert.equal(slot2.slot_key, "signed_letter");
      assert.equal(slot2.status, "pending");

      // Staff cannot review a pending slot before any upload exists
      const reviewPendingRes = await m17OwnerJar.req(
        `/api/dropboxes/${m17DropboxId}/slots/${slot1.id}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision: "approved" }),
        },
      );
      assert.equal(reviewPendingRes.status, 409);

      // Guardrail #3: bogus checklist_slot_id rejected on /init
      const bogusSlotInit = await fetch(
        `${BASE_URL}/api/dropboxes/${m17DropboxId}/init`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.255",
            ...(await solvePowHeaders("dropbox_init", "198.51.100.255")),
          },
          body: JSON.stringify({
            chunk_count: 1,
            total_size_bytes: 32,
            checklist_slot_id: webcrypto.randomUUID(),
          }),
        },
      );
      assert.equal(bogusSlotInit.status, 400);

      async function uploadToChecklistSlot(slotId, secretContent, fakeFilename) {
        const plainBytes = textEncoder.encode(secretContent);
        const initRes = await fetch(
          `${BASE_URL}/api/dropboxes/${m17DropboxId}/init`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "198.51.100.255",
              ...(await solvePowHeaders("dropbox_init", "198.51.100.255")),
            },
            body: JSON.stringify({
              chunk_count: 1,
              total_size_bytes: plainBytes.byteLength,
              checklist_slot_id: slotId,
            }),
          },
        );
        const initJson = await initRes.json();
        if (initRes.status !== 201) {
          return { status: initRes.status, json: initJson };
        }
        const tid = initJson.transfer_uuid;
        createdTransferIds.push(tid);

        const mtk = webcrypto.getRandomValues(new Uint8Array(32));
        const keys = await deriveTransferKeys(mtk, tid);
        const wrapped = await wrapMtkForRecipient(
          mtk,
          m17OwnerBundle.publicKey,
          tid,
        );
        const encMeta = await encryptAesGcm(
          keys.metadataKey,
          textEncoder.encode(
            JSON.stringify({
              version: 1,
              kind: "file",
              filename: fakeFilename,
              mimeType: "application/pdf",
              originalSizeBytes: plainBytes.byteLength,
              chunkCount: 1,
              chunkSizeBytes: 5 * 1024 * 1024,
            }),
          ),
          textEncoder.encode(tid),
        );
        const encChunk = await encryptAesGcm(
          keys.payloadKey,
          plainBytes,
          buildChunkAad(tid, 0, true),
        );
        assert.equal(
          (
            await fetch(initJson.upload_urls[0], {
              method: "PUT",
              headers: { "Content-Type": "application/octet-stream" },
              body: encChunk,
            })
          ).status,
          200,
        );
        const compRes = await fetch(
          `${BASE_URL}/api/dropboxes/${m17DropboxId}/complete`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              transfer_uuid: tid,
              ephemeral_public_key: b64uEncode(wrapped.ephemeralPublicKey),
              wrapped_mtk: b64uEncode(wrapped.wrappedMtk),
              recipient_key_version: 1,
              encrypted_metadata: b64uEncode(encMeta),
            }),
          },
        );
        const compJson = await compRes.json();
        return { status: compRes.status, tid, json: compJson };
      }

      // Upload both slots (reaching max_submissions = 2)
      const up1 = await uploadToChecklistSlot(
        slot1.id,
        "M17-W2-Payload",
        "secret_w2_john_doe_2026.pdf",
      );
      assert.equal(up1.status, 200);
      const up2 = await uploadToChecklistSlot(
        slot2.id,
        "M17-Engagement-Blurry",
        "blurry_engagement.pdf",
      );
      assert.equal(up2.status, 200);

      // Staff approves slot 1 & requests replacement on slot 2
      const approve1Res = await m17OwnerJar.req(
        `/api/dropboxes/${m17DropboxId}/slots/${slot1.id}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision: "approved" }),
        },
      );
      assert.equal(approve1Res.status, 200);
      assert.equal(approve1Res.json.slot.status, "approved");

      const replace2Res = await m17OwnerJar.req(
        `/api/dropboxes/${m17DropboxId}/slots/${slot2.id}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            decision: "replacement_requested",
            review_note: "Page 2 was blurry",
          }),
        },
      );
      assert.equal(replace2Res.status, 200);
      assert.equal(replace2Res.json.slot.status, "replacement_requested");
      assert.equal(replace2Res.json.slot.reviewNote, "Page 2 was blurry");

      // Guardrail #1: public endpoint still returns 200 despite submission_count === max_submissions (2),
      // reflecting approved vs replacement_requested and leaking zero filenames or transfer UUIDs
      const pubAfterReview = await fetch(
        `${BASE_URL}/api/dropboxes/${m17DropboxId}/public`,
      );
      assert.equal(pubAfterReview.status, 200);
      const pubReviewText = await pubAfterReview.text();
      assert.equal(pubReviewText.includes("secret_w2_john_doe_2026.pdf"), false);
      assert.equal(pubReviewText.includes("blurry_engagement.pdf"), false);
      assert.equal(pubReviewText.includes(up1.tid), false);
      assert.equal(pubReviewText.includes(up2.tid), false);
      const pubReviewJson = JSON.parse(pubReviewText);
      assert.equal(pubReviewJson.accepts_new_submissions, false);
      assert.equal(pubReviewJson.checklist_slots[0].status, "approved");
      assert.equal(pubReviewJson.checklist_slots[0].review_note, null);
      assert.equal(
        pubReviewJson.checklist_slots[1].status,
        "replacement_requested",
      );
      assert.equal(
        pubReviewJson.checklist_slots[1].review_note,
        "Page 2 was blurry",
      );

      // Re-uploading to approved slot 1 must return 409 SLOT_ALREADY_APPROVED
      const blockedApproved = await uploadToChecklistSlot(
        slot1.id,
        "OverwriteAttempt",
        "overwrite.pdf",
      );
      assert.equal(blockedApproved.status, 409);
      assert.equal(blockedApproved.json.code, "SLOT_ALREADY_APPROVED");

      // Guardrail #1: Re-uploading to replacement_requested slot 2 succeeds without overflowing max_submissions
      const up2Replacement = await uploadToChecklistSlot(
        slot2.id,
        "M17-Engagement-Clear-V2",
        "clear_engagement_v2.pdf",
      );
      assert.equal(up2Replacement.status, 200);

      const dbSubCheck = await pool.query(
        `SELECT submission_count, max_submissions FROM dropboxes WHERE id = $1`,
        [m17DropboxId],
      );
      assert.equal(dbSubCheck.rows[0].submission_count, 2);
      assert.equal(dbSubCheck.rows[0].max_submissions, 2);

      // Verify slot 2 transitioned back to submitted and cleared review_note in owner API
      const ownerBoxesRes = await m17OwnerJar.req("/api/dropboxes");
      assert.equal(ownerBoxesRes.status, 200);
      const m17Box = ownerBoxesRes.json.dropboxes.find(
        (d) => d.id === m17DropboxId,
      );
      assert.ok(m17Box);
      assert.equal(m17Box.checklistSlots[1].status, "submitted");
      assert.equal(m17Box.checklistSlots[1].reviewNote, null);
      assert.equal(m17Box.checklistSlots[1].latestTransferId, up2Replacement.tid);

      // Governance audit chain includes dropbox.slot_reviewed and verifies cleanly
      const m17AuditRes = await m17OwnerJar.req(
        `/api/audit/governance?scope=user&verify=1`,
      );
      assert.equal(m17AuditRes.status, 200);
      await assertGovernanceChainValid(
        m17AuditRes.json.events,
        "user",
        m17OwnerBundle.id,
      );
      const m17EventTypes = new Set(
        m17AuditRes.json.events.map((e) => e.event_type),
      );
      assert.ok(m17EventTypes.has("dropbox.slot_reviewed"));

      console.log(
        "[27/29] M17 Smart Client Intake (Checklist Slots, Slot Approval & Locking, Replacement Without max_submissions Lockout, Zero Public Leak & Gov Audit) passed",
      );
    }

    // =========================================================================
    // 28. M18 Privacy Tools: Watermarked Previews, Template Defaults & Org Policy Enforcement
    // =========================================================================
    {
      const m18Suffix = `${suffix}-m18`;
      const m18OwnerJar = new ClientJar("198.51.100.252");
      const m18OwnerBundle = await createAccountBundle(
        `e2e-m18-owner-${m18Suffix}@example.com`,
        "M18OwnerPass!2026#",
      );
      const m18SignupRes = await m18OwnerJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", "198.51.100.252")),
        },
        body: JSON.stringify({
          email: m18OwnerBundle.email,
          kdf_salt: b64uEncode(m18OwnerBundle.kdfSalt),
          auth_verifier: b64uEncode(m18OwnerBundle.authVerifier),
          public_key: b64uEncode(m18OwnerBundle.publicKey),
          encrypted_private_key: b64uEncode(m18OwnerBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m18OwnerBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m18SignupRes.status, 201);
      m18OwnerBundle.id = m18SignupRes.json.user.id;
      createdUserIds.push(m18OwnerBundle.id);

      assert.equal(
        (
          await m18OwnerJar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );

      // Create org for policy test
      const m18OrgRes = await m18OwnerJar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: `M18 Privacy Firm ${m18Suffix}` }),
      });
      assert.equal(m18OrgRes.status, 201);
      const m18OrgId = m18OrgRes.json.organization.id;
      createdOrgIds.push(m18OrgId);

      // 1) Request template defaults: watermark_preview: true
      const m18TplRes = await m18OwnerJar.req("/api/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Watermarked Tax Return",
          organization_id: m18OrgId,
          target_kind: "transfer",
          default_ttl_seconds: 86400,
          burn_after_view: false,
          require_pin: false,
          require_attestation: false,
          watermark_preview: true,
        }),
      });
      assert.equal(m18TplRes.status, 201);
      assert.equal(m18TplRes.json.template.watermark_preview, true);

      const m18TplListRes = await m18OwnerJar.req("/api/templates");
      assert.equal(m18TplListRes.status, 200);
      const createdTpl = m18TplListRes.json.templates.find(
        (t) => t.id === m18TplRes.json.template.id,
      );
      assert.ok(createdTpl);
      assert.equal(createdTpl.watermark_preview, true);

      // 2) Backward compatibility: omitting watermark_preview defaults to false
      const defaultPayload = textEncoder.encode("m18-default-no-watermark");
      const defInit = await m18OwnerJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: defaultPayload.byteLength,
          ttl_seconds: 3600,
          burn_after_view: true,
          delivery_mode: "magic_link",
        }),
      });
      assert.equal(defInit.status, 201);
      const defId = defInit.json.transfer_uuid;
      createdTransferIds.push(defId);

      const defMtk = webcrypto.getRandomValues(new Uint8Array(32));
      const defKeys = await deriveTransferKeys(defMtk, defId);
      const defMeta = await encryptAesGcm(
        defKeys.metadataKey,
        textEncoder.encode(
          JSON.stringify({
            version: 1,
            kind: "secret",
            mimeType: "text/plain; charset=utf-8",
            originalSizeBytes: defaultPayload.byteLength,
            chunkCount: 1,
            chunkSizeBytes: 5 * 1024 * 1024,
          }),
        ),
        textEncoder.encode(defId),
      );
      const defChunk = await encryptAesGcm(
        defKeys.payloadKey,
        defaultPayload,
        buildChunkAad(defId, 0, true),
      );
      assert.equal(
        (
          await fetch(defInit.json.upload_urls[0], {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: defChunk,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await m18OwnerJar.req(`/api/transfers/${defId}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ encrypted_metadata: b64uEncode(defMeta) }),
          })
        ).status,
        200,
      );

      const defInfoRes = await fetch(`${BASE_URL}/api/transfers/${defId}/info`);
      assert.equal(defInfoRes.status, 200);
      const defInfoJson = await defInfoRes.json();
      assert.equal(defInfoJson.watermark_preview, false);

      // 3) Enable org policy enforce_watermark_preview = true
      const m18PolPatch = await m18OwnerJar.req(
        `/api/orgs/${m18OrgId}/policies`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            require_pin: false,
            require_split_key_email: false,
            force_burn_after_view: false,
            enforce_watermark_preview: true,
            max_ttl_seconds: null,
            allowed_recipient_domains: [],
          }),
        },
      );
      assert.equal(m18PolPatch.status, 200);
      assert.equal(m18PolPatch.json.policy.enforceWatermarkPreview, true);

      const m18PolGet = await m18OwnerJar.req(`/api/orgs/${m18OrgId}/policies`);
      assert.equal(m18PolGet.status, 200);
      assert.equal(m18PolGet.json.policy.enforceWatermarkPreview, true);

      // Creating transfer without watermark_preview under enforced org policy fails 403
      const blockedInit = await m18OwnerJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization_id: m18OrgId,
          chunk_count: 1,
          total_size_bytes: 24,
          ttl_seconds: 3600,
          burn_after_view: false,
          delivery_mode: "magic_link",
        }),
      });
      assert.equal(blockedInit.status, 403);
      assert.equal(blockedInit.json.code, "ORG_POLICY_VIOLATION");
      assert.equal(blockedInit.json.rule, "enforce_watermark_preview");

      // Creating transfer with watermark_preview: true succeeds and propagates through /info & /reveal
      const wmPayload = textEncoder.encode("m18-watermarked-confidential-text");
      const wmInit = await m18OwnerJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization_id: m18OrgId,
          chunk_count: 1,
          total_size_bytes: wmPayload.byteLength,
          ttl_seconds: 3600,
          burn_after_view: false,
          watermark_preview: true,
          delivery_mode: "magic_link",
        }),
      });
      assert.equal(wmInit.status, 201);
      const wmId = wmInit.json.transfer_uuid;
      createdTransferIds.push(wmId);

      const wmMtk = webcrypto.getRandomValues(new Uint8Array(32));
      const wmKeys = await deriveTransferKeys(wmMtk, wmId);
      const wmMeta = await encryptAesGcm(
        wmKeys.metadataKey,
        textEncoder.encode(
          JSON.stringify({
            version: 1,
            kind: "secret",
            mimeType: "text/plain; charset=utf-8",
            originalSizeBytes: wmPayload.byteLength,
            chunkCount: 1,
            chunkSizeBytes: 5 * 1024 * 1024,
          }),
        ),
        textEncoder.encode(wmId),
      );
      const wmChunk = await encryptAesGcm(
        wmKeys.payloadKey,
        wmPayload,
        buildChunkAad(wmId, 0, true),
      );
      assert.equal(
        (
          await fetch(wmInit.json.upload_urls[0], {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: wmChunk,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await m18OwnerJar.req(`/api/transfers/${wmId}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ encrypted_metadata: b64uEncode(wmMeta) }),
          })
        ).status,
        200,
      );

      const wmInfoRes = await fetch(`${BASE_URL}/api/transfers/${wmId}/info`);
      assert.equal(wmInfoRes.status, 200);
      const wmInfoJson = await wmInfoRes.json();
      assert.equal(wmInfoJson.watermark_preview, true);

      const wmRevealRes = await fetch(`${BASE_URL}/api/transfers/${wmId}/reveal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(wmRevealRes.status, 200);
      const wmRevealJson = await wmRevealRes.json();
      assert.equal(wmRevealJson.watermark_preview, true);

      const downloadedWmChunk = new Uint8Array(
        await (await fetch(wmRevealJson.download_urls[0])).arrayBuffer(),
      );
      const decryptedWmBytes = await decryptAesGcm(
        wmKeys.payloadKey,
        downloadedWmChunk,
        buildChunkAad(wmId, 0, true),
      );
      assert.equal(
        new TextDecoder().decode(decryptedWmBytes),
        "m18-watermarked-confidential-text",
      );

      // Reset policy omitting enforce_watermark_preview to verify schema default compatibility
      const m18PolReset = await m18OwnerJar.req(
        `/api/orgs/${m18OrgId}/policies`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            require_pin: false,
            require_split_key_email: false,
            force_burn_after_view: false,
            max_ttl_seconds: null,
            allowed_recipient_domains: [],
          }),
        },
      );
      assert.equal(m18PolReset.status, 200);
      assert.equal(m18PolReset.json.policy.enforceWatermarkPreview, false);

      console.log(
        "[28/29] M18 Privacy Tools (Watermarked Previews, Template Defaults, Org Policy Enforcement & Backward Compatibility) passed",
      );
    }

    // =========================================================================
    // 29. M19 Auditor Compliance Pack, Multi-Party Sequential Attestations & Quota Guards
    // =========================================================================
    {
      const m19Suffix = `${suffix}-m19`;
      const m19OwnerJar = new ClientJar("198.51.100.251");
      const m19OwnerBundle = await createAccountBundle(
        `e2e-m19-owner-${m19Suffix}@example.com`,
        "M19OwnerPass!2026#",
      );
      const m19SignupRes = await m19OwnerJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", "198.51.100.251")),
        },
        body: JSON.stringify({
          email: m19OwnerBundle.email,
          kdf_salt: b64uEncode(m19OwnerBundle.kdfSalt),
          auth_verifier: b64uEncode(m19OwnerBundle.authVerifier),
          public_key: b64uEncode(m19OwnerBundle.publicKey),
          encrypted_private_key: b64uEncode(m19OwnerBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m19OwnerBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m19SignupRes.status, 201);
      m19OwnerBundle.id = m19SignupRes.json.user.id;
      createdUserIds.push(m19OwnerBundle.id);

      assert.equal(
        (
          await m19OwnerJar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );

      const m19OrgRes = await m19OwnerJar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: `M19 Compliance Firm ${m19Suffix}` }),
      });
      assert.equal(m19OrgRes.status, 201);
      const m19OrgId = m19OrgRes.json.organization.id;
      createdOrgIds.push(m19OrgId);

      // Guardrail #1: reject burn_after_view=true and max_downloads < required_attestation_count
      const badMultiBurn = await m19OwnerJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 20,
          ttl_seconds: 3600,
          burn_after_view: true,
          require_attestation: true,
          required_attestation_count: 2,
          delivery_mode: "magic_link",
        }),
      });
      assert.equal(badMultiBurn.status, 400);

      const badMultiDownloads = await m19OwnerJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 20,
          ttl_seconds: 3600,
          burn_after_view: false,
          max_downloads: 1,
          require_attestation: true,
          required_attestation_count: 2,
          delivery_mode: "magic_link",
        }),
      });
      assert.equal(badMultiDownloads.status, 400);

      // Template with required_attestation_count = 2
      const m19TplRes = await m19OwnerJar.req("/api/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Dual-Sign Wire Release",
          organization_id: m19OrgId,
          target_kind: "transfer",
          default_ttl_seconds: 86400,
          burn_after_view: false,
          max_downloads: 3,
          require_attestation: true,
          required_attestation_count: 2,
        }),
      });
      assert.equal(m19TplRes.status, 201);
      assert.equal(m19TplRes.json.template.required_attestation_count, 2);

      // Initialize transfer requiring 2 sequential attestations
      const m19Plain = textEncoder.encode("m19-dual-attestation-payload");
      const m19ShaHex = Buffer.from(
        await subtle.digest("SHA-256", m19Plain),
      ).toString("hex");
      const m19Init = await m19OwnerJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization_id: m19OrgId,
          chunk_count: 1,
          total_size_bytes: m19Plain.byteLength,
          ttl_seconds: 86400,
          burn_after_view: false,
          max_downloads: 3,
          require_attestation: true,
          required_attestation_count: 2,
          delivery_mode: "magic_link",
        }),
      });
      assert.equal(m19Init.status, 201);
      const m19TxId = m19Init.json.transfer_uuid;
      createdTransferIds.push(m19TxId);

      const m19Mtk = webcrypto.getRandomValues(new Uint8Array(32));
      const m19Keys = await deriveTransferKeys(m19Mtk, m19TxId);
      const m19Meta = await encryptAesGcm(
        m19Keys.metadataKey,
        textEncoder.encode(
          JSON.stringify({
            version: 1,
            kind: "secret",
            mimeType: "text/plain; charset=utf-8",
            originalSizeBytes: m19Plain.byteLength,
            chunkCount: 1,
            chunkSizeBytes: 5 * 1024 * 1024,
          }),
        ),
        textEncoder.encode(m19TxId),
      );
      const m19Chunk = await encryptAesGcm(
        m19Keys.payloadKey,
        m19Plain,
        buildChunkAad(m19TxId, 0, true),
      );
      assert.equal(
        (
          await fetch(m19Init.json.upload_urls[0], {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: m19Chunk,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await m19OwnerJar.req(`/api/transfers/${m19TxId}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ encrypted_metadata: b64uEncode(m19Meta) }),
          })
        ).status,
        200,
      );

      // Reveal #1 issues attest_token with required_attestation_count=2
      const m19Rev1 = await (
        await fetch(`${BASE_URL}/api/transfers/${m19TxId}/reveal`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })
      ).json();
      assert.equal(m19Rev1.require_attestation, true);
      assert.equal(m19Rev1.required_attestation_count, 2);
      assert.equal(m19Rev1.attestation_count, 0);
      assert.equal(m19Rev1.attestation_submitted, false);
      assert.ok(m19Rev1.attest_token);

      // Attestation Step #1
      const att1Res = await fetch(`${BASE_URL}/api/transfers/${m19TxId}/attest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attest_token: m19Rev1.attest_token,
          payload_sha256_hex: m19ShaHex,
          signer_label: "Alice Partner",
        }),
      });
      assert.equal(att1Res.status, 201);
      const att1Json = await att1Res.json();
      assert.equal(att1Json.completed_count, 1);
      assert.equal(att1Json.required_attestation_count, 2);
      assert.equal(att1Json.attestation.receipt.attestation_step, 1);
      assert.equal(att1Json.attestation.receipt.previous_attestation_hash, null);

      // Step #2 with wrong payload SHA-256 fails 409 ATTESTATION_DIGEST_MISMATCH
      const mismatchAtt = await fetch(
        `${BASE_URL}/api/transfers/${m19TxId}/attest`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            attest_token: m19Rev1.attest_token,
            payload_sha256_hex: "f".repeat(64),
            signer_label: "Tampered Bob",
          }),
        },
      );
      assert.equal(mismatchAtt.status, 409);
      const mismatchJson = await mismatchAtt.json();
      assert.equal(mismatchJson.code, "ATTESTATION_DIGEST_MISMATCH");

      // Reveal #2 sees 1 of 2 completed and still emits attest_token
      const m19Rev2 = await (
        await fetch(`${BASE_URL}/api/transfers/${m19TxId}/reveal`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })
      ).json();
      assert.equal(m19Rev2.attestation_count, 1);
      assert.equal(m19Rev2.attestation_submitted, false);
      assert.equal(m19Rev2.attestations.length, 1);
      assert.ok(m19Rev2.attest_token);

      // Attestation Step #2 chains via SHA-256(canonical step 1 envelope)
      const step1Canonical = JSON.stringify(
        sortJsonValueCanonical(att1Json.attestation),
      );
      const expectedStep1Hash = Buffer.from(
        await subtle.digest("SHA-256", textEncoder.encode(step1Canonical)),
      ).toString("hex");

      const att2Res = await fetch(`${BASE_URL}/api/transfers/${m19TxId}/attest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attest_token: m19Rev2.attest_token,
          payload_sha256_hex: m19ShaHex,
          signer_label: "Bob CFO",
        }),
      });
      assert.equal(att2Res.status, 201);
      const att2Json = await att2Res.json();
      assert.equal(att2Json.completed_count, 2);
      assert.equal(att2Json.required_attestation_count, 2);
      assert.equal(att2Json.attestation.receipt.attestation_step, 2);
      assert.equal(
        att2Json.attestation.receipt.previous_attestation_hash,
        expectedStep1Hash,
      );
      assert.equal(att2Json.attestations.length, 2);

      // Step #3 overflow rejected cleanly with 409 ATTESTATION_QUOTA_MET
      const att3Res = await fetch(`${BASE_URL}/api/transfers/${m19TxId}/attest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attest_token: m19Rev2.attest_token,
          payload_sha256_hex: m19ShaHex,
          signer_label: "Extra Signer",
        }),
      });
      assert.equal(att3Res.status, 409);
      const att3Json = await att3Res.json();
      assert.equal(att3Json.code, "ATTESTATION_QUOTA_MET");

      // GET /api/transfers/[id]/attestation returns backward-compatible envelope + attestations[]
      const getAttRes = await m19OwnerJar.req(
        `/api/transfers/${m19TxId}/attestation`,
      );
      assert.equal(getAttRes.status, 200);
      assert.equal(getAttRes.json.algorithm, "Ed25519");
      assert.equal(getAttRes.json.completed_count, 2);
      assert.equal(getAttRes.json.required_attestation_count, 2);
      assert.equal(getAttRes.json.attestations.length, 2);

      // Verify LEFT JOIN LATERAL prevents duplicate rows in GET /api/transfers
      const listTxRes = await m19OwnerJar.req("/api/transfers");
      assert.equal(listTxRes.status, 200);
      const matchingRows = listTxRes.json.transfers.filter(
        (tr) => tr.id === m19TxId,
      );
      assert.equal(matchingRows.length, 1);
      assert.equal(matchingRows[0].attestation_count, 2);
      assert.equal(matchingRows[0].required_attestation_count, 2);

      // Export User & Org Compliance Packs (`gateward-compliance-pack-v1`) and verify offline
      const userPackRes = await m19OwnerJar.req("/api/audit/compliance-pack");
      assert.equal(userPackRes.status, 200);
      const signedPack = userPackRes.json;
      assert.equal(signedPack.algorithm, "Ed25519");
      assert.equal(signedPack.pack.schema, "gateward-compliance-pack-v1");
      assert.equal(signedPack.pack.scope_type, "user");
      assert.equal(signedPack.pack.scope_id, m19OwnerBundle.id);
      assert.equal(signedPack.pack.transfer_audit_chain.anchored_from_genesis, true);
      assert.equal(signedPack.pack.governance_audit_chain.anchored_from_genesis, true);
      assert.ok(signedPack.pack.attestations.length >= 2);
      assert.ok(
        signedPack.pack.governance_audit_chain.events.some(
          (ev) => ev.event_type === "compliance.pack_exported",
        ),
      );

      // Offline Ed25519 signature check against well-known public key
      const wellKnownKeys = await (
        await fetch(`${BASE_URL}/api/well-known/receipt-keys`)
      ).json();
      const pubRawBytes = b64uDecode(wellKnownKeys.keys[0].public_key_raw);
      const edPubKey = await subtle.importKey(
        "raw",
        pubRawBytes,
        { name: "Ed25519" },
        false,
        ["verify"],
      );
      const packSigningBytes = textEncoder.encode(
        `gateward-compliance-pack-v1\n${JSON.stringify(sortJsonValueCanonical(signedPack.pack))}`,
      );
      const packSigOk = await subtle.verify(
        "Ed25519",
        edPubKey,
        b64uDecode(signedPack.signature),
        packSigningBytes,
      );
      assert.equal(packSigOk, true);

      // Verify governance & transfer SHA-256 chains in the exported compliance pack
      await assertGovernanceChainValid(
        signedPack.pack.governance_audit_chain.events,
        "user",
        m19OwnerBundle.id,
      );
      let prevTxHash = "0".repeat(64);
      for (const ev of signedPack.pack.transfer_audit_chain.events) {
        assert.equal(ev.prev_event_hash, prevTxHash);
        const txCanonical = [
          "gateward-audit-v1",
          String(ev.seq),
          ev.id,
          ev.transfer_id ?? "",
          ev.actor_user_id ?? "",
          ev.event_type,
          String(ev.ip_hash_prefix ?? "").slice(0, 12),
          new Date(ev.created_at).toISOString(),
          ev.prev_event_hash,
        ].join("|");
        const txDigest = Buffer.from(
          await subtle.digest("SHA-256", textEncoder.encode(txCanonical)),
        ).toString("hex");
        assert.equal(ev.event_hash, txDigest);
        prevTxHash = ev.event_hash;
      }

      // Org Compliance Pack export includes policy snapshot + org governance chain
      const orgPackRes = await m19OwnerJar.req(
        `/api/audit/compliance-pack?org_id=${m19OrgId}`,
      );
      assert.equal(orgPackRes.status, 200);
      assert.equal(orgPackRes.json.pack.scope_type, "org");
      assert.equal(orgPackRes.json.pack.scope_id, m19OrgId);
      assert.ok(orgPackRes.json.pack.policy_snapshot);
      await assertGovernanceChainValid(
        orgPackRes.json.pack.governance_audit_chain.events,
        "org",
        m19OrgId,
      );

      console.log(
        "[29/29] M19 Auditor Compliance Pack, Multi-Party Sequential Attestations & Quota Guards passed",
      );
    }

    // =========================================================================
    // 30. M22 Smarter Client Intake & Automated Chasing (Format Hints, Zero-Knowledge Boundary, Multi-Checkpoint Auto-Chase, Short-TTL & Resume Guardrails)
    // =========================================================================
    {
      const m22Suffix = `${suffix}-m22`;
      const m22OwnerJar = new ClientJar("198.51.100.249");
      const m22OwnerBundle = await createAccountBundle(
        `e2e-m22-owner-${m22Suffix}@example.com`,
        "M22OwnerPass!2026#",
      );
      const m22SignupRes = await m22OwnerJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", "198.51.100.249")),
        },
        body: JSON.stringify({
          email: m22OwnerBundle.email,
          kdf_salt: b64uEncode(m22OwnerBundle.kdfSalt),
          auth_verifier: b64uEncode(m22OwnerBundle.authVerifier),
          public_key: b64uEncode(m22OwnerBundle.publicKey),
          encrypted_private_key: b64uEncode(m22OwnerBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m22OwnerBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m22SignupRes.status, 201);
      m22OwnerBundle.id = m22SignupRes.json.user.id;
      createdUserIds.push(m22OwnerBundle.id);

      assert.equal(
        (
          await m22OwnerJar.req("/api/billing/dev-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tier: "team" }),
          })
        ).status,
        200,
      );

      const m22ChaseEmail = `chase-client-${m22Suffix}@example.com`;

      // Guardrail 1: Short-TTL checkpoint rejection (24h dropbox cannot schedule 48h or 24h reminders)
      const shortTtl48 = await m22OwnerJar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "M22 Short TTL 48h",
          ttl_seconds: 86400,
          reminder_email: m22ChaseEmail,
          reminder_offsets_hours: [48],
        }),
      });
      assert.equal(shortTtl48.status, 400);
      assert.match(
        String(shortTtl48.json.error),
        /15 minutes before the 48h reminder checkpoint/i,
      );

      const shortTtl24 = await m22OwnerJar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "M22 Short TTL 24h",
          ttl_seconds: 86400,
          reminder_email: m22ChaseEmail,
          reminder_offsets_hours: [24],
        }),
      });
      assert.equal(shortTtl24.status, 400);
      assert.match(
        String(shortTtl24.json.error),
        /15 minutes before the 24h reminder checkpoint/i,
      );

      // Create 7-day smart-intake dropbox with 2 required checklist slots + multi-checkpoint Auto-Chase [48, 24, 4]
      const m22BoxRes = await m22OwnerJar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "M22 Smart Tax Intake",
          max_size_bytes: 50 * 1024 * 1024,
          max_submissions: 4,
          ttl_seconds: 7 * 86400,
          rename_pattern: "{slot}_{date}_{index}",
          reminder_email: m22ChaseEmail,
          reminder_offsets_hours: [48, 24, 4],
          checklist_slots: [
            {
              slot_key: "slot_1",
              label: "Signed Tax Form 1040",
              instructions: "Upload PDF only",
              accepted_extensions: [".PDF", "pdf"],
              strict_extensions: false,
              rename_pattern: "{slot}_{orig}",
              required: true,
            },
            {
              slot_key: "slot_2",
              label: "Employer W-2 Statement",
              instructions: "Upload W-2",
              accepted_extensions: ["pdf", "jpg"],
              strict_extensions: true,
              required: true,
            },
          ],
        }),
      });
      assert.equal(m22BoxRes.status, 201);
      const m22DropboxId = m22BoxRes.json.dropbox.id;
      createdDropboxIds.push(m22DropboxId);
      assert.equal(m22BoxRes.json.dropbox.renamePattern, "{slot}_{date}_{index}");
      assert.equal(m22BoxRes.json.dropbox.chaseEnabled, true);
      assert.equal(m22BoxRes.json.dropbox.reminderSchedules.length, 3);
      assert.deepEqual(
        m22BoxRes.json.dropbox.reminderSchedules.map((s) => s.offsetHours),
        [48, 24, 4],
      );

      // Verify dropbox_reminder_schedules + background_jobs contain zero email PII
      const schedDb = await pool.query(
        `SELECT id, offset_hours, status
         FROM dropbox_reminder_schedules
         WHERE dropbox_id = $1
         ORDER BY offset_hours DESC`,
        [m22DropboxId],
      );
      assert.equal(schedDb.rows.length, 3);
      assert.deepEqual(
        schedDb.rows.map((r) => [r.offset_hours, r.status]),
        [
          [48, "pending"],
          [24, "pending"],
          [4, "pending"],
        ],
      );
      const sched48Id = schedDb.rows[0].id;
      const sched24Id = schedDb.rows[1].id;
      const sched4Id = schedDb.rows[2].id;

      const jobsDb = await pool.query(
        `SELECT id, payload_json
         FROM background_jobs
         WHERE job_type = 'reminder.send'
           AND payload_json->>'target_id' = $1`,
        [m22DropboxId],
      );
      assert.equal(jobsDb.rows.length, 3);
      for (const jr of jobsDb.rows) {
        createdJobIds.push(jr.id);
        assert.equal(JSON.stringify(jr.payload_json).includes(m22ChaseEmail), false);
      }

      // Zero-knowledge public endpoint check: exposes hints, omits rename_pattern and reminder_email
      const pubRes = await fetch(
        `${BASE_URL}/api/dropboxes/${m22DropboxId}/public`,
      );
      assert.equal(pubRes.status, 200);
      const pubJson = await pubRes.json();
      assert.equal(pubJson.rename_pattern, undefined);
      assert.equal(pubJson.reminder_email, undefined);
      assert.equal(pubJson.checklist_slots.length, 2);
      const m22Slot1 = pubJson.checklist_slots[0];
      const m22Slot2 = pubJson.checklist_slots[1];
      assert.equal(m22Slot1.instructions, "Upload PDF only");
      assert.deepEqual(m22Slot1.accepted_extensions, ["pdf"]);
      assert.equal(m22Slot1.strict_extensions, false);
      assert.equal(m22Slot1.rename_pattern, undefined);
      assert.equal(m22Slot2.instructions, "Upload W-2");
      assert.deepEqual(m22Slot2.accepted_extensions, ["pdf", "jpg"]);
      assert.equal(m22Slot2.strict_extensions, true);

      async function uploadM22Slot(slotId, secretContent, secretFilename) {
        const plainBytes = textEncoder.encode(secretContent);
        const initRes = await fetch(
          `${BASE_URL}/api/dropboxes/${m22DropboxId}/init`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "198.51.100.248",
              ...(await solvePowHeaders("dropbox_init", "198.51.100.248")),
            },
            body: JSON.stringify({
              chunk_count: 1,
              total_size_bytes: plainBytes.byteLength,
              checklist_slot_id: slotId,
            }),
          },
        );
        assert.equal(initRes.status, 201);
        const initJson = await initRes.json();
        const tid = initJson.transfer_uuid;
        createdTransferIds.push(tid);

        const mtk = webcrypto.getRandomValues(new Uint8Array(32));
        const keys = await deriveTransferKeys(mtk, tid);
        const wrapped = await wrapMtkForRecipient(
          mtk,
          m22OwnerBundle.publicKey,
          tid,
        );
        const encMeta = await encryptAesGcm(
          keys.metadataKey,
          textEncoder.encode(
            JSON.stringify({
              version: 1,
              kind: "file",
              filename: secretFilename,
              mimeType: "application/pdf",
              originalSizeBytes: plainBytes.byteLength,
              chunkCount: 1,
              chunkSizeBytes: 5 * 1024 * 1024,
            }),
          ),
          textEncoder.encode(tid),
        );
        const encChunk = await encryptAesGcm(
          keys.payloadKey,
          plainBytes,
          buildChunkAad(tid, 0, true),
        );
        assert.equal(
          (
            await fetch(initJson.upload_urls[0], {
              method: "PUT",
              headers: { "Content-Type": "application/octet-stream" },
              body: encChunk,
            })
          ).status,
          200,
        );
        const compRes = await fetch(
          `${BASE_URL}/api/dropboxes/${m22DropboxId}/complete`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              transfer_uuid: tid,
              ephemeral_public_key: b64uEncode(wrapped.ephemeralPublicKey),
              wrapped_mtk: b64uEncode(wrapped.wrappedMtk),
              recipient_key_version: 1,
              encrypted_metadata: b64uEncode(encMeta),
            }),
          },
        );
        assert.equal(compRes.status, 200);
      }

      // Partial upload (1 of 2 required slots): reminder_email must remain intact and schedules pending
      await uploadM22Slot(
        m22Slot1.id,
        "M22-Secret-1040-Payload",
        "confidential_1040_alice.pdf",
      );
      const afterPartialBox = await pool.query(
        `SELECT reminder_email, reminder_scrubbed_at FROM dropboxes WHERE id = $1`,
        [m22DropboxId],
      );
      assert.equal(afterPartialBox.rows[0].reminder_email, m22ChaseEmail);
      assert.equal(afterPartialBox.rows[0].reminder_scrubbed_at, null);

      // Trigger first escalating reminder (48h) via internal job runner
      await clearMailpitMessages();
      await pool.query(
        `UPDATE background_jobs
         SET run_at = NOW() - INTERVAL '1 minute'
         WHERE job_type = 'reminder.send'
           AND payload_json->>'target_id' = $1
           AND payload_json->>'schedule_id' = $2`,
        [m22DropboxId, sched48Id],
      );
      const chaseRun1 = await fetch(`${BASE_URL}/api/internal/jobs/run`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${CRON_SECRET}`,
        },
        body: JSON.stringify({ job_types: ["reminder.send"] }),
      });
      assert.equal(chaseRun1.status, 200);

      const sched48After = await pool.query(
        `SELECT status, sent_at FROM dropbox_reminder_schedules WHERE id = $1`,
        [sched48Id],
      );
      assert.equal(sched48After.rows[0].status, "sent");
      assert.ok(sched48After.rows[0].sent_at);

      const chaseMail1 = await waitForMailpitMessage(
        m22ChaseEmail,
        "1 of 2 requested items remaining",
      );
      const chaseBody1 = `${chaseMail1.HTML ?? ""}\n${chaseMail1.Text ?? ""}`;
      assert.ok(chaseBody1.includes("1 of 2 requested items remaining"));
      assert.ok(chaseBody1.includes(`/u/${m22DropboxId}`));
      // Zero slot notes, slot labels, or filenames leaked
      assert.equal(chaseBody1.includes("Upload PDF only"), false);
      assert.equal(chaseBody1.includes("Upload W-2"), false);
      assert.equal(chaseBody1.includes("Signed Tax Form 1040"), false);
      assert.equal(chaseBody1.includes("Employer W-2 Statement"), false);
      assert.equal(chaseBody1.includes("confidential_1040_alice"), false);

      // Guardrail 2: Pause -> overdue 24h schedule -> Resume suppresses overdue without burst
      const pauseRes = await m22OwnerJar.req(
        `/api/dropboxes/${m22DropboxId}/chase`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "pause" }),
        },
      );
      assert.equal(pauseRes.status, 200);
      assert.ok(pauseRes.json.chase_paused_at);

      await pool.query(
        `UPDATE dropbox_reminder_schedules
         SET scheduled_for = NOW() - INTERVAL '5 minutes'
         WHERE id = $1`,
        [sched24Id],
      );

      await clearMailpitMessages();
      const resumeRes = await m22OwnerJar.req(
        `/api/dropboxes/${m22DropboxId}/chase`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "resume" }),
        },
      );
      assert.equal(resumeRes.status, 200);
      assert.equal(resumeRes.json.chase_paused_at, null);
      const resumeSchedMap = new Map(
        resumeRes.json.reminder_schedules.map((s) => [s.id, s.status]),
      );
      assert.equal(resumeSchedMap.get(sched24Id), "suppressed");

      const sched244AfterResume = await pool.query(
        `SELECT id, status FROM dropbox_reminder_schedules WHERE id = ANY($1::uuid[])`,
        [[sched24Id, sched4Id]],
      );
      const byIdResume = new Map(
        sched244AfterResume.rows.map((r) => [r.id, r.status]),
      );
      assert.equal(byIdResume.get(sched24Id), "suppressed");
      assert.equal(byIdResume.get(sched4Id), "pending");

      // Make the suppressed 24h job due and trigger runner -> zero emails sent
      await pool.query(
        `UPDATE background_jobs
         SET run_at = NOW() - INTERVAL '1 minute'
         WHERE job_type = 'reminder.send'
           AND payload_json->>'target_id' = $1
           AND payload_json->>'schedule_id' = $2`,
        [m22DropboxId, sched24Id],
      );
      const chaseRunAfterResume = await fetch(`${BASE_URL}/api/internal/jobs/run`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${CRON_SECRET}`,
        },
        body: JSON.stringify({ job_types: ["reminder.send"] }),
      });
      assert.equal(chaseRunAfterResume.status, 200);
      const mailAfterResume = await listMailpitMessages();
      assert.equal(mailAfterResume.length, 0);

      // Upload Slot 2 (2 of 2 required fulfilled) -> auto-suppresses 4h schedule & scrubs reminder_email
      await uploadM22Slot(
        m22Slot2.id,
        "M22-Secret-W2-Payload",
        "w2_secret_alice.pdf",
      );
      const sched4AfterFulfill = await pool.query(
        `SELECT status FROM dropbox_reminder_schedules WHERE id = $1`,
        [sched4Id],
      );
      assert.equal(sched4AfterFulfill.rows[0].status, "suppressed");

      const fulfilledBoxDb = await pool.query(
        `SELECT reminder_email, reminder_scrubbed_at FROM dropboxes WHERE id = $1`,
        [m22DropboxId],
      );
      assert.equal(fulfilledBoxDb.rows[0].reminder_email, null);
      assert.ok(fulfilledBoxDb.rows[0].reminder_scrubbed_at);

      // Cancel action immediately cancels pending schedules & scrubs reminder_email
      const m22Box2Res = await m22OwnerJar.req("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "M22 Cancel Chase Test",
          ttl_seconds: 7 * 86400,
          reminder_email: `cancel-${m22ChaseEmail}`,
          reminder_offsets_hours: [4],
        }),
      });
      assert.equal(m22Box2Res.status, 201);
      const m22DropboxId2 = m22Box2Res.json.dropbox.id;
      createdDropboxIds.push(m22DropboxId2);

      const cancelJobsDb = await pool.query(
        `SELECT id FROM background_jobs WHERE job_type = 'reminder.send' AND payload_json->>'target_id' = $1`,
        [m22DropboxId2],
      );
      for (const r of cancelJobsDb.rows) createdJobIds.push(r.id);

      const cancelRes = await m22OwnerJar.req(
        `/api/dropboxes/${m22DropboxId2}/chase`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "cancel" }),
        },
      );
      assert.equal(cancelRes.status, 200);
      assert.ok(cancelRes.json.chase_cancelled_at);

      const cancelledBoxDb = await pool.query(
        `SELECT reminder_email, chase_cancelled_at FROM dropboxes WHERE id = $1`,
        [m22DropboxId2],
      );
      assert.equal(cancelledBoxDb.rows[0].reminder_email, null);
      assert.ok(cancelledBoxDb.rows[0].chase_cancelled_at);

      const cancelledSchedDb = await pool.query(
        `SELECT status FROM dropbox_reminder_schedules WHERE dropbox_id = $1`,
        [m22DropboxId2],
      );
      assert.equal(cancelledSchedDb.rows[0].status, "cancelled");

      const govChaseAudit = await pool.query(
        `SELECT event_type FROM governance_audit_events
         WHERE scope_id = $1 AND event_type = 'dropbox.chase_updated'`,
        [m22OwnerBundle.id],
      );
      assert.ok(govChaseAudit.rows.length >= 3);

      console.log(
        "[30/32] M22 Smarter Client Intake & Automated Chasing (Format Hints, Zero-Knowledge Public Boundary, Multi-Checkpoint Auto-Chase, Short-TTL & Resume Guardrails, Fulfillment Scrub & Cancel) passed",
      );
    }

    // 31. M23: Hardened Viewing (Fence View) & Visual Signature Stamps on Delivery Attestations
    {
      const m23Email = `m23-sender-${Date.now()}@example.com`;
      const m23Password = "M23Hardened!2026#";
      const m23Bundle = await createAccountBundle(m23Email, m23Password);
      const m23Jar = new ClientJar("198.51.100.231");
      const m23Signup = await m23Jar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", m23Jar.forwardedIp)),
        },
        body: JSON.stringify({
          email: m23Bundle.email,
          kdf_salt: b64uEncode(m23Bundle.kdfSalt),
          auth_verifier: b64uEncode(m23Bundle.authVerifier),
          public_key: b64uEncode(m23Bundle.publicKey),
          encrypted_private_key: b64uEncode(m23Bundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m23Bundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m23Signup.status, 201);
      m23Bundle.id = m23Signup.json.user.id;
      createdUserIds.push(m23Bundle.id);

      const m23PrivPkcs8 = await unwrapPrivateKeyWithKek(
        m23Password,
        b64uEncode(m23Bundle.kdfSalt),
        b64uEncode(m23Bundle.encryptedPrivateKey),
      );
      const m23PrivKey = await subtle.importKey(
        "pkcs8",
        m23PrivPkcs8,
        { name: "X25519" },
        false,
        ["deriveBits"],
      );

      // 31a: Transfer with require_fence_view=true, watermark_preview=true, require_attestation=true
      const m23Init = await m23Jar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 16,
          ttl_seconds: 3600,
          burn_after_view: false,
          delivery_mode: "magic_link",
          require_attestation: true,
          watermark_preview: true,
          require_fence_view: true,
        }),
      });
      assert.equal(m23Init.status, 201);
      const m23TxId = m23Init.json.transfer_uuid;
      createdTransferIds.push(m23TxId);

      const m23Mtk = webcrypto.getRandomValues(new Uint8Array(32));
      const m23Keys = await deriveTransferKeys(m23Mtk, m23TxId);
      const m23Plain = textEncoder.encode("m23-fence-secret");
      const m23ChunkEnc = await encryptAesGcm(
        m23Keys.payloadKey,
        m23Plain,
        buildChunkAad(m23TxId, 0, true),
      );
      const m23MetaEnc = await encryptAesGcm(
        m23Keys.metadataKey,
        textEncoder.encode(
          JSON.stringify({
            version: 1,
            kind: "secret",
            mimeType: "text/plain; charset=utf-8",
            originalSizeBytes: m23Plain.byteLength,
            chunkCount: 1,
            chunkSizeBytes: 5 * 1024 * 1024,
          }),
        ),
        textEncoder.encode(m23TxId),
      );
      assert.equal(
        (
          await fetch(m23Init.json.upload_urls[0], {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: m23ChunkEnc,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await m23Jar.req(`/api/transfers/${m23TxId}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ encrypted_metadata: b64uEncode(m23MetaEnc) }),
          })
        ).status,
        200,
      );

      // Reveal as unauthenticated recipient & confirm Fence View + sender_public_key + attest_token
      const m23GuestJar = new ClientJar("198.51.100.232");
      const m23Reveal = await m23GuestJar.req(`/api/transfers/${m23TxId}/reveal`, {
        method: "POST",
      });
      assert.equal(m23Reveal.status, 200);
      assert.equal(m23Reveal.json.require_fence_view, true);
      assert.equal(m23Reveal.json.watermark_preview, true);
      assert.ok(m23Reveal.json.sender_public_key);
      assert.ok(m23Reveal.json.attest_token);

      // Encrypt a synthetic PNG visual signature stamp to sender's X25519 key
      const sampleSigPng = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
        0x49, 0x48, 0x44, 0x52, 0x01, 0x02, 0x03, 0x04,
      ]);
      const sigShaBuf = await subtle.digest("SHA-256", sampleSigPng);
      const sigShaHex = Buffer.from(sigShaBuf).toString("hex");
      const payloadShaBuf = await subtle.digest("SHA-256", m23Plain);
      const payloadShaHex = Buffer.from(payloadShaBuf).toString("hex");

      const ephKp = await subtle.generateKey({ name: "X25519" }, true, [
        "deriveBits",
      ]);
      const ephPubRaw = new Uint8Array(
        await subtle.exportKey("raw", ephKp.publicKey),
      );
      const senderPubCrypto = await subtle.importKey(
        "raw",
        b64uDecode(m23Reveal.json.sender_public_key),
        { name: "X25519" },
        false,
        [],
      );
      const sharedBits = await subtle.deriveBits(
        { name: "X25519", public: senderPubCrypto },
        ephKp.privateKey,
        256,
      );
      const sigHkdf = await subtle.importKey(
        "raw",
        new Uint8Array(sharedBits),
        "HKDF",
        false,
        ["deriveKey"],
      );
      const sigAesKey = await subtle.deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: textEncoder.encode(m23TxId),
          info: textEncoder.encode("gateward-v1-attestation-sig"),
        },
        sigHkdf,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt"],
      );
      const sigAad = textEncoder.encode(
        `gateward-v1-attestation-sig:${m23TxId}:${sigShaHex}`,
      );
      const encSigBytes = await encryptAesGcm(sigAesKey, sampleSigPng, sigAad);

      const attestRes = await m23GuestJar.req(`/api/transfers/${m23TxId}/attest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attest_token: m23Reveal.json.attest_token,
          payload_sha256_hex: payloadShaHex,
          signer_label: "M23 Recipient",
          signature_sha256_hex: sigShaHex,
          signature_mode: "drawn",
          signature_ephemeral_public_key: b64uEncode(ephPubRaw),
          encrypted_signature: b64uEncode(encSigBytes),
        }),
      });
      assert.equal(attestRes.status, 201);
      assert.equal(
        attestRes.json.attestation.receipt.signature_sha256_hex,
        sigShaHex,
      );
      assert.equal(attestRes.json.attestation.receipt.signature_mode, "drawn");

      // Offline Ed25519 CLI verification of stamped receipt
      const m23TmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gateward-m23-"));
      try {
        const attPath = path.join(m23TmpDir, "attestation.json");
        fs.writeFileSync(attPath, JSON.stringify(attestRes.json.attestation));
        const cliAttOut = execFileSync(
          process.execPath,
          ["bin/gateward.mjs", "receipt", "verify", attPath],
          { cwd: process.cwd(), encoding: "utf8" },
        );
        assert.ok(cliAttOut.includes("VALID Ed25519 receipt"));
      } finally {
        fs.rmSync(m23TmpDir, { recursive: true, force: true });
      }

      // Sender GET /attestation returns signature_envelopes["1"], decryptable in RAM & matching sigShaHex
      const senderAttGet = await m23Jar.req(
        `/api/transfers/${m23TxId}/attestation`,
      );
      assert.equal(senderAttGet.status, 200);
      assert.ok(senderAttGet.json.signature_envelopes?.["1"]);
      const env1 = senderAttGet.json.signature_envelopes["1"];
      const decEphPub = await subtle.importKey(
        "raw",
        b64uDecode(env1.ephemeral_public_key),
        { name: "X25519" },
        false,
        [],
      );
      const decShared = await subtle.deriveBits(
        { name: "X25519", public: decEphPub },
        m23PrivKey,
        256,
      );
      const decHkdf = await subtle.importKey(
        "raw",
        new Uint8Array(decShared),
        "HKDF",
        false,
        ["deriveKey"],
      );
      const decAesKey = await subtle.deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: textEncoder.encode(m23TxId),
          info: textEncoder.encode("gateward-v1-attestation-sig"),
        },
        decHkdf,
        { name: "AES-GCM", length: 256 },
        false,
        ["decrypt"],
      );
      const decryptedSigPng = await decryptAesGcm(
        decAesKey,
        b64uDecode(env1.encrypted_signature),
        sigAad,
      );
      assert.deepEqual(decryptedSigPng, sampleSigPng);

      // ?download=1 must return clean signed JSON without ciphertext fields
      const senderAttDl = await m23Jar.req(
        `/api/transfers/${m23TxId}/attestation?download=1`,
      );
      assert.equal(senderAttDl.status, 200);
      assert.equal(senderAttDl.json.signature_envelopes, undefined);

      // 31b: Hash-only fallback (typed initials commitment without encrypted blob) succeeds
      const m23Init2 = await m23Jar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 16,
          ttl_seconds: 3600,
          burn_after_view: false,
          delivery_mode: "magic_link",
          require_attestation: true,
        }),
      });
      assert.equal(m23Init2.status, 201);
      const m23TxId2 = m23Init2.json.transfer_uuid;
      createdTransferIds.push(m23TxId2);
      const m23Mtk2 = webcrypto.getRandomValues(new Uint8Array(32));
      const m23Keys2 = await deriveTransferKeys(m23Mtk2, m23TxId2);
      const m23ChunkEnc2 = await encryptAesGcm(
        m23Keys2.payloadKey,
        m23Plain,
        buildChunkAad(m23TxId2, 0, true),
      );
      const m23MetaEnc2 = await encryptAesGcm(
        m23Keys2.metadataKey,
        textEncoder.encode(
          JSON.stringify({
            version: 1,
            kind: "secret",
            mimeType: "text/plain; charset=utf-8",
            originalSizeBytes: m23Plain.byteLength,
            chunkCount: 1,
            chunkSizeBytes: 5 * 1024 * 1024,
          }),
        ),
        textEncoder.encode(m23TxId2),
      );
      assert.equal(
        (
          await fetch(m23Init2.json.upload_urls[0], {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: m23ChunkEnc2,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await m23Jar.req(`/api/transfers/${m23TxId2}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ encrypted_metadata: b64uEncode(m23MetaEnc2) }),
          })
        ).status,
        200,
      );
      const m23Reveal2 = await m23GuestJar.req(
        `/api/transfers/${m23TxId2}/reveal`,
        { method: "POST" },
      );
      assert.equal(m23Reveal2.status, 200);
      assert.equal(m23Reveal2.json.require_fence_view, false);

      const attestRes2 = await m23GuestJar.req(
        `/api/transfers/${m23TxId2}/attest`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            attest_token: m23Reveal2.json.attest_token,
            payload_sha256_hex: payloadShaHex,
            signature_sha256_hex: sigShaHex,
            signature_mode: "typed",
          }),
        },
      );
      assert.equal(attestRes2.status, 201);
      assert.equal(attestRes2.json.attestation.receipt.signature_mode, "typed");
      assert.equal(
        attestRes2.json.attestation.receipt.signature_sha256_hex,
        sigShaHex,
      );

      console.log(
        "[31/32] M23 Hardened Viewing (Fence View) & Zero-Knowledge Visual Signature Stamps on Attestations passed",
      );
    }

    // 32. M25A: Interactive Webhook Test Event Delivery & CLI Polish (version, completion, dir send -> receive)
    {
      const m25Email = `m25a-dev-${Date.now()}@example.com`;
      const m25Bundle = await createAccountBundle(m25Email, "M25aDevPass!2026#");
      const m25Jar = new ClientJar("198.51.100.251");
      const m25Signup = await m25Jar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", m25Jar.forwardedIp)),
        },
        body: JSON.stringify({
          email: m25Bundle.email,
          kdf_salt: b64uEncode(m25Bundle.kdfSalt),
          auth_verifier: b64uEncode(m25Bundle.authVerifier),
          public_key: b64uEncode(m25Bundle.publicKey),
          encrypted_private_key: b64uEncode(m25Bundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m25Bundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(m25Signup.status, 201);
      m25Bundle.id = m25Signup.json.user.id;
      createdUserIds.push(m25Bundle.id);

      const m25KeyRes = await m25Jar.req("/api/developer/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "M25A CLI Polish Key",
          scopes: ["transfers:write", "transfers:read"],
        }),
      });
      assert.equal(m25KeyRes.status, 201);
      const m25ApiKey = m25KeyRes.json.token;

      const capturedTestDeliveries = [];
      const m25HookServer = http.createServer((req, res) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          const rawBody = Buffer.concat(chunks).toString("utf8");
          capturedTestDeliveries.push({
            headers: req.headers,
            rawBody,
            parsed: JSON.parse(rawBody),
          });
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ probed: true }));
        });
      });

      const m25TempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gateward-m25a-"));
      try {
        await new Promise((resolve) =>
          m25HookServer.listen(0, "127.0.0.1", resolve),
        );
        const hookAddr = m25HookServer.address();
        assert.ok(hookAddr && typeof hookAddr === "object");

        const hookCreate = await m25Jar.req("/api/developer/webhooks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: `http://127.0.0.1:${hookAddr.port}/test-probe`,
            events: ["transfer.created"],
          }),
        });
        assert.equal(hookCreate.status, 201);
        const m25HookId = hookCreate.json.webhook.id;
        const m25HookSecret = hookCreate.json.signing_secret;

        const testProbeRes = await m25Jar.req(
          `/api/developer/webhooks/${m25HookId}/test`,
          { method: "POST" },
        );
        assert.equal(testProbeRes.status, 200);
        assert.equal(testProbeRes.json.delivered, true);
        assert.equal(testProbeRes.json.statusCode, 200);
        assert.equal(testProbeRes.json.payload.event, "webhook.test");
        assert.equal(capturedTestDeliveries.length, 1);

        const captured = capturedTestDeliveries[0];
        assert.equal(captured.headers["x-gateward-event"], "webhook.test");
        const sigHeader = String(captured.headers["x-gateward-signature"] ?? "");
        const sigMatch = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sigHeader);
        assert.ok(sigMatch);
        const expectedHmac = createHmac("sha256", m25HookSecret)
          .update(`${sigMatch[1]}.${captured.rawBody}`)
          .digest("hex");
        assert.equal(sigMatch[2], expectedHmac);

        const m25Deliveries = await m25Jar.req(
          `/api/developer/webhooks/${m25HookId}/deliveries`,
        );
        assert.equal(m25Deliveries.status, 200);
        assert.ok(
          m25Deliveries.json.deliveries.some(
            (d) => d.eventType === "webhook.test" && d.status === "delivered",
          ),
        );

        // CLI version --json & completion bash
        const verOut = execFileSync(
          process.execPath,
          ["bin/gateward.mjs", "version", "--json"],
          { cwd: process.cwd(), encoding: "utf8" },
        );
        const verJson = JSON.parse(verOut);
        assert.equal(verJson.cli, "gateward");
        assert.equal(verJson.protocolSpec, "docs/PROTOCOL.md");

        const compOut = execFileSync(
          process.execPath,
          ["bin/gateward.mjs", "completion", "bash"],
          { cwd: process.cwd(), encoding: "utf8" },
        );
        assert.ok(compOut.includes("_gateward_completions"));

        // CLI directory send -> receive bundle round-trip with GATEWARD_URL
        const bundleInputDir = path.join(m25TempDir, "client-folder");
        fs.mkdirSync(path.join(bundleInputDir, "sub"), { recursive: true });
        fs.writeFileSync(path.join(bundleInputDir, "readme.txt"), "root-doc-m25a");
        fs.writeFileSync(path.join(bundleInputDir, "sub", "brief.txt"), "nested-doc-m25a");

        const sendDirOut = execFileSync(
          process.execPath,
          ["bin/gateward.mjs", "send", bundleInputDir, "--json"],
          {
            cwd: process.cwd(),
            encoding: "utf8",
            env: {
              ...process.env,
              GATEWARD_URL: BASE_URL,
              GATEWARD_API_KEY: m25ApiKey,
            },
          },
        );
        const sendDirJson = JSON.parse(sendDirOut.trim());
        assert.ok(sendDirJson.transfer_uuid);
        assert.ok(String(sendDirJson.url).includes("#"));
        createdTransferIds.push(sendDirJson.transfer_uuid);

        const bundleOutDir = path.join(m25TempDir, "decrypted-out");
        execFileSync(
          process.execPath,
          ["bin/gateward.mjs", "receive", sendDirJson.url, "--out", bundleOutDir],
          { cwd: process.cwd(), encoding: "utf8" },
        );
        assert.equal(
          fs.readFileSync(path.join(bundleOutDir, "readme.txt"), "utf8"),
          "root-doc-m25a",
        );
        assert.equal(
          fs.readFileSync(path.join(bundleOutDir, "sub__brief.txt"), "utf8"),
          "nested-doc-m25a",
        );

        console.log(
          "[32/32] M25A Webhook Test Delivery (HMAC webhook.test) & CLI Polish (version, completion, dir send -> receive) passed",
        );
      } finally {
        await new Promise((resolve) => m25HookServer.close(resolve));
        fs.rmSync(m25TempDir, { recursive: true, force: true });
      }
    }

    // 33. M26: Granular Notification Preferences (P2-5), Zero-Oracle Abuse Reporting (P2-9), & Metadata-Only Operator Console (P2-8)
    {
      const m26UserEmail = `m26-user-${Date.now()}@example.com`;
      const m26UserBundle = await createAccountBundle(m26UserEmail, "M26User!2026#");
      const m26UserJar = new ClientJar("198.51.100.252");

      const uSignup = await m26UserJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", m26UserJar.forwardedIp)),
        },
        body: JSON.stringify({
          email: m26UserBundle.email,
          kdf_salt: b64uEncode(m26UserBundle.kdfSalt),
          auth_verifier: b64uEncode(m26UserBundle.authVerifier),
          public_key: b64uEncode(m26UserBundle.publicKey),
          encrypted_private_key: b64uEncode(m26UserBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            m26UserBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(uSignup.status, 201);
      createdUserIds.push(uSignup.json.user.id);

      // 33a. Verify all 6 granular notification defaults and preference PATCH gating
      const getPrefs = await m26UserJar.req("/api/account/preferences");
      assert.equal(getPrefs.status, 200);
      assert.equal(getPrefs.json.preferences.notify_on_transfer_viewed, true);
      assert.equal(getPrefs.json.preferences.notify_on_transfer_burned, true);
      assert.equal(getPrefs.json.preferences.notify_on_dropbox_submission, true);
      assert.equal(
        getPrefs.json.preferences.notify_on_attestation_completed,
        true,
      );
      assert.equal(getPrefs.json.preferences.notify_on_room_item, true);
      assert.equal(getPrefs.json.preferences.notify_on_expiry_summary, true);

      const mutePrefs = await m26UserJar.req("/api/account/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          notify_on_transfer_viewed: false,
          notify_on_transfer_burned: false,
          notify_on_attestation_completed: false,
          notify_on_expiry_summary: false,
        }),
      });
      assert.equal(mutePrefs.status, 200);
      assert.equal(mutePrefs.json.preferences.notify_on_transfer_viewed, false);
      assert.equal(mutePrefs.json.preferences.notify_on_transfer_burned, false);
      assert.equal(
        mutePrefs.json.preferences.notify_on_attestation_completed,
        false,
      );
      assert.equal(mutePrefs.json.preferences.notify_on_expiry_summary, false);

      // Helper to create an active transfer for m26UserJar
      async function createM26Transfer() {
        const payloadBytes = textEncoder.encode("m26-abused-or-viewed-secret");
        const initRes = await m26UserJar.req("/api/transfers/init", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chunk_count: 1,
            total_size_bytes: payloadBytes.byteLength,
            ttl_seconds: 86400,
            burn_after_view: false,
          }),
        });
        assert.equal(initRes.status, 201);
        const txId = initRes.json.transfer_uuid;
        createdTransferIds.push(txId);
        const txMtk = webcrypto.getRandomValues(new Uint8Array(32));
        const txKeys = await deriveTransferKeys(txMtk, txId);
        const txMeta = await encryptAesGcm(
          txKeys.metadataKey,
          textEncoder.encode(
            JSON.stringify({
              version: 1,
              kind: "secret",
              mimeType: "text/plain; charset=utf-8",
              originalSizeBytes: payloadBytes.byteLength,
              chunkCount: 1,
              chunkSizeBytes: 5 * 1024 * 1024,
            }),
          ),
          textEncoder.encode(txId),
        );
        const txChunk = await encryptAesGcm(
          txKeys.payloadKey,
          payloadBytes,
          buildChunkAad(txId, 0, true),
        );
        assert.equal(
          (
            await fetch(initRes.json.upload_urls[0], {
              method: "PUT",
              headers: { "Content-Type": "application/octet-stream" },
              body: txChunk,
            })
          ).status,
          200,
        );
        assert.equal(
          (
            await m26UserJar.req(`/api/transfers/${txId}/complete`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ encrypted_metadata: b64uEncode(txMeta) }),
            })
          ).status,
          200,
        );
        return txId;
      }

      const mutedTxId = await createM26Transfer();
      await clearMailpitMessages();
      const guestViewer = new ClientJar("198.51.100.253");
      const revMuted = await guestViewer.req(`/api/transfers/${mutedTxId}/reveal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(revMuted.status, 200);
      await new Promise((r) => setTimeout(r, 400));
      const msgsWhileMuted = await listMailpitMessages();
      assert.equal(
        msgsWhileMuted.filter((m) =>
          (m.To ?? []).some(
            (r) => String(r.Address).toLowerCase() === m26UserEmail,
          ),
        ).length,
        0,
        "Muted notify_on_transfer_viewed must suppress activity email",
      );

      // Re-enable and verify email arrives
      assert.equal(
        (
          await m26UserJar.req("/api/account/preferences", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ notify_on_transfer_viewed: true }),
          })
        ).status,
        200,
      );
      const revEnabled = await guestViewer.req(
        `/api/transfers/${mutedTxId}/reveal`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      assert.equal(revEnabled.status, 200);
      await waitForMailpitMessage(m26UserEmail, "was viewed");

      // 33b. Public Zero-Oracle Abuse Reporting (PoW enforced + #fragment redaction)
      const targetTxId = await createM26Transfer();

      const noPowAbuse = await fetch(`${BASE_URL}/api/abuse/report`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "198.51.100.254",
        },
        body: JSON.stringify({
          target_kind: "transfer",
          target_id: targetTxId,
          category: "phishing",
          reason: "Missing PoW test report reason.",
        }),
      });
      assert.equal(noPowAbuse.status, 403);

      const abusePow = await solvePowHeaders("abuse_report", "198.51.100.254");
      const leakedFrag = "SuperSecretMtkFragmentKey1234567890";
      const report1 = await fetch(`${BASE_URL}/api/abuse/report`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "198.51.100.254",
          ...abusePow,
        },
        body: JSON.stringify({
          target_kind: "transfer",
          target_id: targetTxId,
          category: "phishing",
          reason: `Phishing lure sent at ${BASE_URL}/d/${targetTxId}#${leakedFrag}`,
        }),
      });
      assert.equal(report1.status, 202);
      const report1Json = await report1.json();
      assert.ok(report1Json.ok && report1Json.reference_id);
      createdAbuseReportIds.push(report1Json.reference_id);

      // Replayed PoW must be rejected
      const replayAbuse = await fetch(`${BASE_URL}/api/abuse/report`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "198.51.100.254",
          ...abusePow,
        },
        body: JSON.stringify({
          target_kind: "transfer",
          target_id: targetTxId,
          category: "spam",
          reason: "Replayed PoW test report reason.",
        }),
      });
      assert.equal(replayAbuse.status, 403);

      // Strict Zero-Oracle: nonexistent random UUID still returns uniform 202
      const fakeUuid = webcrypto.randomUUID();
      const reportFake = await fetch(`${BASE_URL}/api/abuse/report`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "198.51.100.254",
          ...(await solvePowHeaders("abuse_report", "198.51.100.254")),
        },
        body: JSON.stringify({
          target_kind: "dropbox",
          target_id: fakeUuid,
          category: "malware",
          reason: "Nonexistent target UUID should still return 202 Accepted.",
        }),
      });
      assert.equal(reportFake.status, 202);
      const reportFakeJson = await reportFake.json();
      createdAbuseReportIds.push(reportFakeJson.reference_id);

      // 33c. Operator RBAC / Non-discoverable 404 + Metadata-Only Triage & Emergency Burn
      // Regular user gets uniform 404 on /api/operator/* and /app/operator
      assert.equal((await m26UserJar.req("/api/operator/overview")).status, 404);
      assert.equal((await m26UserJar.req("/app/operator")).status, 404);

      const opBundle = await createAccountBundle(
        "operator-m26@example.com",
        "M26Operator!2026#",
      );
      const opJar = new ClientJar("198.51.100.255");
      const opSignup = await opJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", opJar.forwardedIp)),
        },
        body: JSON.stringify({
          email: opBundle.email,
          kdf_salt: b64uEncode(opBundle.kdfSalt),
          auth_verifier: b64uEncode(opBundle.authVerifier),
          public_key: b64uEncode(opBundle.publicKey),
          encrypted_private_key: b64uEncode(opBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            opBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(opSignup.status, 201);
      const opUserId = opSignup.json.user.id;
      createdUserIds.push(opUserId);

      // Unverified operator (email_verified_at IS NULL) must still get 404
      assert.equal((await opJar.req("/api/operator/overview")).status, 404);
      assert.equal((await opJar.req("/app/operator")).status, 404);

      // Mark operator email verified, then test Bearer API key rejection vs cookie session acceptance
      await pool.query(
        `UPDATE users SET email_verified_at = NOW() WHERE id = $1`,
        [opUserId],
      );

      const opApiKeyRes = await opJar.req("/api/developer/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Operator Rejected Key",
          scopes: ["transfers:read", "transfers:write"],
        }),
      });
      assert.equal(opApiKeyRes.status, 201);
      const opBearerRes = await fetch(`${BASE_URL}/api/operator/overview`, {
        headers: { Authorization: `Bearer ${opApiKeyRes.json.token}` },
      });
      assert.equal(
        opBearerRes.status,
        404,
        "Operator API must reject Bearer gw_live_* API keys with uniform 404",
      );

      // Before unlocking /operator, verified operator receives 403 OPERATOR_UNLOCK_REQUIRED
      const lockedOv = await opJar.req("/api/operator/overview");
      assert.equal(lockedOv.status, 403);
      assert.equal(lockedOv.json.code, "OPERATOR_UNLOCK_REQUIRED");

      // Unlock /operator console via client-side derived verifier (zero-knowledge)
      const unlockRes = await opJar.req("/api/operator/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "password",
          passwordVerifier: b64uEncode(opBundle.authVerifier),
        }),
      });
      assert.equal(unlockRes.status, 200);
      assert.equal(unlockRes.json.ok, true);

      const opOv = await opJar.req("/api/operator/overview");
      assert.equal(opOv.status, 200);
      assert.ok(opOv.json.overview.counts.open_reports >= 2);
      assert.equal((await opJar.req("/app/operator")).status, 200);

      // Confirm #fragment secret was stripped from stored report
      const opReports = await opJar.req("/api/operator/reports?status=open");
      assert.equal(opReports.status, 200);
      const matchedReport1 = opReports.json.reports.find(
        (r) => r.id === report1Json.reference_id,
      );
      assert.ok(matchedReport1);
      assert.ok(!matchedReport1.reason.includes(leakedFrag));
      assert.ok(matchedReport1.reason.includes("#[fragment-redacted]"));

      // Triage nonexistent dropbox report as dismissed
      const dismissRes = await opJar.req(
        `/api/operator/reports/${reportFakeJson.reference_id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: "dismissed",
            resolution_note: "Target UUID does not exist.",
          }),
        },
      );
      assert.equal(dismissRes.status, 200);
      assert.equal(dismissRes.json.report.status, "dismissed");

      // Metadata-only lookup must never expose encrypted fields or emails
      const lookupRes = await opJar.req(
        `/api/operator/lookup?target_kind=transfer&target_id=${targetTxId}`,
      );
      assert.equal(lookupRes.status, 200);
      assert.equal(lookupRes.json.metadata.found, true);
      assert.equal(lookupRes.json.metadata.status, "active");
      assert.equal(lookupRes.json.metadata.encrypted_metadata, undefined);
      assert.equal(lookupRes.json.metadata.sender_email, undefined);

      // Emergency takedown of targetTxId
      const takedownRes = await opJar.req("/api/operator/takedown", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_kind: "transfer",
          target_id: targetTxId,
          reason: "Confirmed phishing takedown",
        }),
      });
      assert.equal(takedownRes.status, 200);
      assert.equal(takedownRes.json.new_status, "burned");
      assert.equal(takedownRes.json.storage_purged, true);
      assert.equal(takedownRes.json.reports_actioned, 1);

      // Confirm S3 object purged and guest reveal now unavailable
      let s3StillExists = true;
      try {
        await s3.send(
          new HeadObjectCommand({
            Bucket: S3_BUCKET,
            Key: `transfers/${targetTxId}/chunk-0`,
          }),
        );
      } catch {
        s3StillExists = false;
      }
      assert.equal(s3StillExists, false, "S3 ciphertext chunk must be purged");

      const postTakedownReveal = await guestViewer.req(
        `/api/transfers/${targetTxId}/reveal`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      assert.equal(postTakedownReveal.status, 410);

      // Confirm report1 is now actioned and governance audit event recorded
      const govAuditRes = await pool.query(
        `SELECT event_type, target_id
         FROM governance_audit_events
         WHERE scope_id = $1
           AND event_type IN ('operator.report_triaged', 'operator.resource_takedown')`,
        [opUserId],
      );
      assert.ok(govAuditRes.rowCount >= 2);

      // Private Operator Sandbox isolation & Cache-Control check
      const sandboxUpsert = await opJar.req("/api/operator/sandbox", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          announcement_banner: "Private Sandbox Banner E2E",
          announcement_level: "warning",
          preview_plan_tier: "free",
        }),
      });
      assert.equal(sandboxUpsert.status, 200);
      assert.equal(
        sandboxUpsert.headers.get("cache-control"),
        "private, no-store",
      );

      const opSandboxStatus = await opJar.req("/api/system/status");
      assert.equal(opSandboxStatus.status, 200);
      assert.equal(opSandboxStatus.json.is_operator, true);
      assert.equal(opSandboxStatus.json.is_sandbox, true);

      // Even if a regular user forges gw_operator_sandbox=1, server never serves sandbox state
      const prevUserCookie = m26UserJar.cookie;
      m26UserJar.cookie = `${prevUserCookie}; gw_operator_sandbox=1`;
      const userStatusDuringSandbox = await m26UserJar.req("/api/system/status");
      m26UserJar.cookie = prevUserCookie;
      assert.equal(userStatusDuringSandbox.status, 200);
      assert.equal(userStatusDuringSandbox.json.is_sandbox, false);

      const sandboxExit = await opJar.req("/api/operator/sandbox/exit", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      assert.equal(sandboxExit.status, 200);

      // Maintenance mode operator immunity, 503 non-operator lockout & session revocation
      try {
        const stepUpVerifyRes = await opJar.req("/api/operator/step-up/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "password",
            passwordVerifier: b64uEncode(opBundle.authVerifier),
          }),
        });
        assert.equal(stepUpVerifyRes.status, 200);

        const enableMaint = await opJar.req("/api/operator/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            maintenance_mode: true,
            countdown_seconds: 0,
            maintenance_revoke_sessions: true,
            maintenance_message: "E2E emergency maintenance check",
          }),
        });
        assert.equal(enableMaint.status, 200);
        assert.equal(enableMaint.json.settings.maintenanceMode, true);

        // Verified operator stays signed in across /operator, /api/operator/*, and /app
        assert.equal((await opJar.req("/api/operator/overview")).status, 200);
        assert.equal((await opJar.req("/app")).status, 200);
        assert.equal((await opJar.req("/api/auth/me")).status, 200);

        // Guest traffic receives 503 and normal user session was revoked
        const guestMaintRes = await fetch(`${BASE_URL}/`);
        assert.equal(guestMaintRes.status, 503);
        const revokedUserMe = await m26UserJar.req("/api/auth/me");
        assert.equal(revokedUserMe.status, 401);
      } finally {
        await opJar
          .req("/api/operator/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ maintenance_mode: false }),
          })
          .catch(() => undefined);
        await pool.query(
          `UPDATE system_settings
           SET maintenance_mode = FALSE,
               maintenance_starts_at = NULL,
               maintenance_revoke_sessions = FALSE,
               maintenance_sessions_revoked_at = NULL
           WHERE id = 1`,
        );
      }

      // Locking Admin Console immediately requires unlock again
      const lockRes = await opJar.req("/api/operator/lock", { method: "POST" });
      assert.equal(lockRes.status, 200);
      const afterLockOv = await opJar.req("/api/operator/overview");
      assert.equal(afterLockOv.status, 403);
      assert.equal(afterLockOv.json.code, "OPERATOR_UNLOCK_REQUIRED");

      console.log(
        "[33/33] M26 Notification Preferences, Zero-Oracle PoW Abuse Reporting & Operator Console passed",
      );
    }

    // 34. Security Hardening Pass 1 Live Regression Checks
    {
      const secIpA = "198.51.100.241";
      const secIpB = "198.51.100.242";
      const secOwnerEmail = `sec-owner-${Date.now()}@example.com`;
      const secMemberEmail = `sec-member-${Date.now()}@example.com`;
      const secOwnerJar = new ClientJar(secIpA);
      const secMemberJar = new ClientJar(secIpB);
      const [secOwnerBundle, secMemberBundle] = await Promise.all([
        createAccountBundle(secOwnerEmail, "SecOwnerPass!2026#"),
        createAccountBundle(secMemberEmail, "SecMemberPass!2026#"),
      ]);

      const secOwnerSignup = await secOwnerJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", secIpA)),
        },
        body: JSON.stringify({
          email: secOwnerBundle.email,
          kdf_salt: b64uEncode(secOwnerBundle.kdfSalt),
          auth_verifier: b64uEncode(secOwnerBundle.authVerifier),
          public_key: b64uEncode(secOwnerBundle.publicKey),
          encrypted_private_key: b64uEncode(secOwnerBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            secOwnerBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(secOwnerSignup.status, 201);
      const secOwnerId = secOwnerSignup.json.user.id;
      createdUserIds.push(secOwnerId);

      const secMemberSignup = await secMemberJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", secIpB)),
        },
        body: JSON.stringify({
          email: secMemberBundle.email,
          kdf_salt: b64uEncode(secMemberBundle.kdfSalt),
          auth_verifier: b64uEncode(secMemberBundle.authVerifier),
          public_key: b64uEncode(secMemberBundle.publicKey),
          encrypted_private_key: b64uEncode(secMemberBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            secMemberBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(secMemberSignup.status, 201);
      const secMemberId = secMemberSignup.json.user.id;
      createdUserIds.push(secMemberId);

      // Operator email password reset disabled (H-4): returns uniform 200 without creating token or sending mail
      await clearMailpitMessages();
      const opResetReq = await new ClientJar("198.51.100.243").req(
        "/api/auth/password-reset/request",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await solvePowHeaders("password_reset", "198.51.100.243")),
          },
          body: JSON.stringify({ email: "operator-m26@example.com" }),
        },
      );
      assert.equal(opResetReq.status, 200);
      const opTokensRes = await pool.query(
        `SELECT COUNT(*)::int AS c
         FROM password_reset_tokens prt
         JOIN users u ON u.id = prt.user_id
         WHERE u.email = 'operator-m26@example.com'`,
      );
      assert.equal(opTokensRes.rows[0].c, 0);

      // M-6: Negative total_size_bytes returns 400 (not 500)
      const negSizeRes = await secMemberJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chunk_count: 1, total_size_bytes: -1 }),
      });
      assert.equal(negSizeRes.status, 400);

      // M-7: Free tier burn_after_view=true + 30d TTL rejected with 403 MAX_TTL_EXCEEDED
      const freeTtlBurnRes = await secMemberJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 64,
          ttl_seconds: 2592000,
          burn_after_view: true,
        }),
      });
      assert.equal(freeTtlBurnRes.status, 403);
      assert.equal(freeTtlBurnRes.json.code, "MAX_TTL_EXCEEDED");

      // M-3: Cross-origin & Sec-Fetch-Site: cross-site POST rejected 403 by proxy CSRF guard
      const csrfOriginRes = await secMemberJar.req("/api/transfers/init", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
        },
        body: JSON.stringify({ chunk_count: 1, total_size_bytes: 64 }),
      });
      assert.equal(csrfOriginRes.status, 403);

      const csrfFetchSiteRes = await secMemberJar.req("/api/transfers/init", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({ chunk_count: 1, total_size_bytes: 64 }),
      });
      assert.equal(csrfFetchSiteRes.status, 403);

      // H-6: Presigned PUT rejects oversized payload because Content-Length is signed
      const freeInitOk = await secMemberJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chunk_count: 1, total_size_bytes: 16 }),
      });
      assert.equal(freeInitOk.status, 201);
      createdTransferIds.push(freeInitOk.json.transfer_uuid);
      const oversizePut = await fetch(freeInitOk.json.upload_urls[0], {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Uint8Array(128),
      });
      assert.ok(!oversizePut.ok && oversizePut.status >= 400);

      // H-1, H-2, H-3, M-4: Revoked member IDORs + Org API key isolation
      await pool.query(
        `UPDATE users SET plan_tier = 'team', email_verified_at = NOW() WHERE id = $1`,
        [secOwnerId],
      );
      const secOrgRes = await secOwnerJar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Sec Hardening Test Org" }),
      });
      assert.equal(secOrgRes.status, 201);
      const secOrgId = secOrgRes.json.organization.id;
      createdOrgIds.push(secOrgId);

      await pool.query(
        `INSERT INTO organization_members (organization_id, user_id, role, status)
         VALUES ($1, $2, 'admin', 'active')`,
        [secOrgId, secMemberId],
      );

      // Personal transfer by owner + org-scoped API key must reject personal scope
      const ownerPersonalTx = await secOwnerJar.req("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chunk_count: 1, total_size_bytes: 16 }),
      });
      assert.equal(ownerPersonalTx.status, 201);
      createdTransferIds.push(ownerPersonalTx.json.transfer_uuid);

      const secOrgKeyRes = await secOwnerJar.req("/api/developer/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Org Scoped Key",
          organization_id: secOrgId,
          scopes: ["transfers:read", "transfers:write"],
        }),
      });
      assert.equal(secOrgKeyRes.status, 201);
      const secOrgApiKey = secOrgKeyRes.json.token;

      const orgKeyPersonalInit = await fetch(`${BASE_URL}/api/transfers/init`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secOrgApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chunk_count: 1,
          total_size_bytes: 16,
          organization_id: null,
        }),
      });
      assert.equal(orgKeyPersonalInit.status, 403);

      const orgKeyPersonalResume = await fetch(
        `${BASE_URL}/api/transfers/${ownerPersonalTx.json.transfer_uuid}/resume`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${secOrgApiKey}`,
          },
        },
      );
      assert.equal(orgKeyPersonalResume.status, 403);

      const orgKeyTransfersList = await fetch(`${BASE_URL}/api/transfers`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${secOrgApiKey}`,
        },
      });
      assert.equal(orgKeyTransfersList.status, 200);
      const orgKeyListJson = await orgKeyTransfersList.json();
      assert.equal(
        (orgKeyListJson.transfers ?? []).some(
          (t) => t.id === ownerPersonalTx.json.transfer_uuid,
        ),
        false,
        "Org-scoped API key must never list personal transfers",
      );

      // Member creates org room, org batch, org webhook, then is revoked
      const secRoomId = webcrypto.randomUUID();
      const memberRoomRes = await secMemberJar.req("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: secRoomId,
          organization_id: secOrgId,
          encrypted_room_meta: b64uEncode(new Uint8Array(40).fill(5)),
          access_verifier: b64uEncode(new Uint8Array(32).fill(3)),
          ttl_seconds: 86400,
          recipient_envelopes: [
            {
              user_id: secMemberId,
              ephemeral_public_key: b64uEncode(new Uint8Array(32).fill(1)),
              wrapped_room_key: b64uEncode(new Uint8Array(60).fill(2)),
              recipient_key_version: 1,
            },
          ],
        }),
      });
      assert.equal(memberRoomRes.status, 201);
      createdRoomIds.push(secRoomId);

      const memberBatchRes = await secMemberJar.req("/api/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "transfer",
          recipient_count: 1,
          organization_id: secOrgId,
        }),
      });
      assert.equal(memberBatchRes.status, 201);
      const secBatchId = memberBatchRes.json.batch.id;
      createdBatchIds.push(secBatchId);

      const memberWebhookRes = await secMemberJar.req("/api/developer/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: "http://127.0.0.1:49999/hook",
          events: ["transfer.created"],
          organization_id: secOrgId,
        }),
      });
      assert.equal(memberWebhookRes.status, 201);
      const secWebhookId = memberWebhookRes.json.webhook.id;

      // Revoke membership and verify all creator shortcuts are blocked
      await pool.query(
        `UPDATE organization_members
         SET status = 'revoked'
         WHERE organization_id = $1 AND user_id = $2`,
        [secOrgId, secMemberId],
      );

      const revokedReceiptStatus = (
        await secMemberJar.req(`/api/rooms/${secRoomId}/receipt`)
      ).status;
      assert.ok([403, 404].includes(revokedReceiptStatus));

      const revokedBurnStatus = (
        await secMemberJar.req(`/api/rooms/${secRoomId}/burn`, {
          method: "POST",
        })
      ).status;
      assert.ok([403, 404].includes(revokedBurnStatus));

      const revokedBatchRevokeStatus = (
        await secMemberJar.req(`/api/batches/${secBatchId}/revoke`, {
          method: "POST",
        })
      ).status;
      assert.ok([403, 404].includes(revokedBatchRevokeStatus));
      assert.equal(
        (await secMemberJar.req(`/api/batches/${secBatchId}`)).status,
        404,
      );
      assert.equal(
        (
          await secMemberJar.req(`/api/developer/webhooks/${secWebhookId}`, {
            method: "DELETE",
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await secMemberJar.req(
            `/api/developer/webhooks/${secWebhookId}/deliveries`,
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await secMemberJar.req(`/api/developer/webhooks/${secWebhookId}/test`, {
            method: "POST",
          })
        ).status,
        404,
      );

      console.log(
        "[34/34] Security Hardening Pass 1 regressions (IDORs, API key isolation, operator reset, CSRF, Content-Length, TTL & Fuzz) passed",
      );
    }

    // 35. Section 0 DB Integrity, Indexing, Full Reaper Pruning & Worker Concurrency (H-8, H-9, M-10, M-11)
    {
      // M-10: Confirm required indexes exist in Postgres
      const idxRes = await pool.query(
        `SELECT indexname
         FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = ANY($1::text[])`,
        [
          [
            "idx_transfers_dropbox",
            "idx_background_jobs_pending",
            "idx_background_jobs_periodic_unique",
            "idx_governance_audit_event_type_seq",
            "idx_webhook_deliveries_prune",
            "idx_billing_webhook_events_processed",
            "idx_operator_sandbox_expires",
          ],
        ],
      );
      assert.equal(
        idxRes.rows.length,
        7,
        `Missing expected Section 0 indexes: found ${idxRes.rows.map((r) => r.indexname).join(", ")}`,
      );

      // H-8: Deleting an acting org member preserves governance_audit_events.actor_user_id and org chain validity
      const h8OwnerEmail = `h8-owner-${Date.now()}@example.com`;
      const h8MemberEmail = `h8-member-${Date.now()}@example.com`;
      const h8OwnerJar = new ClientJar("198.51.100.244");
      const h8MemberJar = new ClientJar("198.51.100.245");
      const [h8OwnerBundle, h8MemberBundle] = await Promise.all([
        createAccountBundle(h8OwnerEmail, "H8OwnerPass!2026#"),
        createAccountBundle(h8MemberEmail, "H8MemberPass!2026#"),
      ]);

      const h8OwnerSignup = await h8OwnerJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", "198.51.100.244")),
        },
        body: JSON.stringify({
          email: h8OwnerBundle.email,
          kdf_salt: b64uEncode(h8OwnerBundle.kdfSalt),
          auth_verifier: b64uEncode(h8OwnerBundle.authVerifier),
          public_key: b64uEncode(h8OwnerBundle.publicKey),
          encrypted_private_key: b64uEncode(h8OwnerBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            h8OwnerBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(h8OwnerSignup.status, 201);
      const h8OwnerId = h8OwnerSignup.json.user.id;
      createdUserIds.push(h8OwnerId);

      // Confirm legal pass terms acceptance persisted on signup
      const termsRow = await pool.query(
        `SELECT terms_accepted_at, terms_version FROM users WHERE id = $1`,
        [h8OwnerId],
      );
      assert.ok(termsRow.rows[0]?.terms_accepted_at);
      assert.equal(termsRow.rows[0]?.terms_version, "2026-12-02");

      const h8MemberSignup = await h8MemberJar.req("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await solvePowHeaders("auth_signup", "198.51.100.245")),
        },
        body: JSON.stringify({
          email: h8MemberBundle.email,
          kdf_salt: b64uEncode(h8MemberBundle.kdfSalt),
          auth_verifier: b64uEncode(h8MemberBundle.authVerifier),
          public_key: b64uEncode(h8MemberBundle.publicKey),
          encrypted_private_key: b64uEncode(h8MemberBundle.encryptedPrivateKey),
          recovery_encrypted_private_key: b64uEncode(
            h8MemberBundle.recoveryEncryptedPrivateKey,
          ),
          tos_accepted: true,
        }),
      });
      assert.equal(h8MemberSignup.status, 201);
      const h8MemberId = h8MemberSignup.json.user.id;
      createdUserIds.push(h8MemberId);

      await pool.query(
        `UPDATE users SET plan_tier = 'team', email_verified_at = NOW() WHERE id = $1`,
        [h8OwnerId],
      );
      const h8OrgRes = await h8OwnerJar.req("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "H8 Audit Chain Integrity Org" }),
      });
      assert.equal(h8OrgRes.status, 201);
      const h8OrgId = h8OrgRes.json.organization.id;
      createdOrgIds.push(h8OrgId);

      await pool.query(
        `INSERT INTO organization_members (organization_id, user_id, role, status)
         VALUES ($1, $2, 'admin', 'active')`,
        [h8OrgId, h8MemberId],
      );

      // Acting member writes an org governance audit event (room.created)
      const h8RoomId = webcrypto.randomUUID();
      const h8RoomRes = await h8MemberJar.req("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: h8RoomId,
          organization_id: h8OrgId,
          encrypted_room_meta: b64uEncode(new Uint8Array(40).fill(5)),
          access_verifier: b64uEncode(new Uint8Array(32).fill(3)),
          ttl_seconds: 86400,
          recipient_envelopes: [
            {
              user_id: h8MemberId,
              ephemeral_public_key: b64uEncode(new Uint8Array(32).fill(1)),
              wrapped_room_key: b64uEncode(new Uint8Array(60).fill(2)),
              recipient_key_version: 1,
            },
          ],
        }),
      });
      assert.equal(h8RoomRes.status, 201);
      createdRoomIds.push(h8RoomId);

      // Reassign room creator to owner (same as account delete) and delete acting user
      await pool.query(
        `UPDATE exchange_rooms SET creator_user_id = $2 WHERE id = $1`,
        [h8RoomId, h8OwnerId],
      );
      await pool.query(`DELETE FROM users WHERE id = $1`, [h8MemberId]);

      const h8AuditRes = await pool.query(
        `SELECT actor_user_id
         FROM governance_audit_events
         WHERE scope_type = 'org' AND scope_id = $1 AND event_type = 'room.created'
         LIMIT 1`,
        [h8OrgId],
      );
      assert.equal(h8AuditRes.rows[0]?.actor_user_id, h8MemberId);

      // Verify H8 org governance chain stays intact via owner's authenticated governance GET or operator audit verify
      const h8GovCheck = await h8OwnerJar.req(
        `/api/audit/governance?scope=org&org_id=${h8OrgId}`,
      );
      assert.equal(h8GovCheck.status, 200);
      assert.equal(h8GovCheck.json.events.some((e) => e.actor_user_id === h8MemberId), true);

      // H-9 / M-10: Reaper prunes expired rows across all 7 tables without touching active rows
      const oldJobId = webcrypto.randomUUID();
      const freshJobId = webcrypto.randomUUID();
      const expiredSessionId = webcrypto.randomUUID();
      const expiredWebauthnId = webcrypto.randomUUID();
      const expiredRecoveryId = webcrypto.randomUUID();
      const oldWebhookId = webcrypto.randomUUID();
      const oldDeliveryId = webcrypto.randomUUID();
      const activeDeliveryId = webcrypto.randomUUID();
      const oldBillingEventId = `evt_old_${Date.now()}`;
      const sandboxSessionId = webcrypto.randomUUID();

      await pool.query(
        `INSERT INTO background_jobs (id, job_type, payload_json, status, completed_at, created_at)
         VALUES
           ($1, 'email.send', '{}'::jsonb, 'completed', NOW() - INTERVAL '8 days', NOW() - INTERVAL '8 days'),
           ($2, 'email.send', '{}'::jsonb, 'pending', NULL, NOW())`,
        [oldJobId, freshJobId],
      );
      await pool.query(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at)
         VALUES
           ($1, $3, $4, NOW() - INTERVAL '1 hour'),
           ($2, $3, $5, NOW() + INTERVAL '1 hour')`,
        [
          expiredSessionId,
          sandboxSessionId,
          h8OwnerId,
          `expired-tok-${Date.now()}`,
          `active-sandbox-tok-${Date.now()}`,
        ],
      );
      await pool.query(
        `INSERT INTO operator_sandbox_sessions (session_id, operator_user_id, expires_at)
         VALUES ($1, $2, NOW() - INTERVAL '10 minutes')`,
        [sandboxSessionId, h8OwnerId],
      );
      await pool.query(
        `INSERT INTO webauthn_challenges (id, user_id, challenge, kind, expires_at)
         VALUES ($1, $2, 'old-chal', 'login', NOW() - INTERVAL '1 hour')`,
        [expiredWebauthnId, h8OwnerId],
      );
      await pool.query(
        `INSERT INTO recovery_challenges (id, user_id, expected_proof_hash, expires_at)
         VALUES ($1, $2, 'old-proof', NOW() - INTERVAL '1 hour')`,
        [expiredRecoveryId, h8OwnerId],
      );
      await pool.query(
        `INSERT INTO webhooks (id, user_id, url, events, secret_ciphertext)
         VALUES ($1, $2, 'https://hooks.example.com/prune', ARRAY['transfer.created'], $3)`,
        [oldWebhookId, h8OwnerId, Buffer.from("dummy")],
      );
      await pool.query(
        `INSERT INTO webhook_deliveries (id, webhook_id, event_type, payload_json, status, created_at)
         VALUES
           ($1, $3, 'transfer.created', '{}'::jsonb, 'delivered', NOW() - INTERVAL '35 days'),
           ($2, $3, 'transfer.created', '{}'::jsonb, 'pending', NOW() - INTERVAL '35 days')`,
        [oldDeliveryId, activeDeliveryId, oldWebhookId],
      );
      await pool.query(
        `INSERT INTO billing_webhook_events (event_id, provider, event_type, processed_at)
         VALUES ($1, 'stripe', 'invoice.paid', NOW() - INTERVAL '95 days')`,
        [oldBillingEventId],
      );

      const pruneReaperRes = await fetch(`${BASE_URL}/api/internal/reaper`, {
        method: "POST",
        headers: { Authorization: `Bearer ${CRON_SECRET}` },
      });
      assert.equal(pruneReaperRes.status, 200);
      const pruneReaperJson = await pruneReaperRes.json();
      assert.ok(pruneReaperJson.background_jobs_pruned >= 1);
      assert.ok(pruneReaperJson.sessions_pruned >= 1);
      assert.ok(pruneReaperJson.webauthn_challenges_pruned >= 1);
      assert.ok(pruneReaperJson.recovery_challenges_pruned >= 1);
      assert.ok(pruneReaperJson.sandbox_sessions_pruned >= 1);
      assert.ok(pruneReaperJson.webhook_deliveries_pruned >= 1);
      assert.ok(pruneReaperJson.billing_events_pruned >= 1);

      // Confirm fresh/pending rows survived while expired/old rows were removed
      assert.equal(
        (await pool.query(`SELECT 1 FROM background_jobs WHERE id = $1`, [oldJobId])).rowCount,
        0,
      );
      assert.equal(
        (await pool.query(`SELECT 1 FROM background_jobs WHERE id = $1`, [freshJobId])).rowCount,
        1,
      );
      assert.equal(
        (await pool.query(`SELECT 1 FROM webhook_deliveries WHERE id = $1`, [activeDeliveryId])).rowCount,
        1,
      );
      await pool.query(`DELETE FROM background_jobs WHERE id = $1`, [freshJobId]);
      await pool.query(`DELETE FROM webhooks WHERE id = $1`, [oldWebhookId]);
      await pool.query(`DELETE FROM sessions WHERE id = $1`, [sandboxSessionId]);

      // M-11: Partial unique index prevents duplicate active periodic jobs cleanly
      const periodicType = "reaper.sweep";
      await pool.query(
        `DELETE FROM background_jobs WHERE job_type = $1 AND status IN ('pending', 'running')`,
        [periodicType],
      );
      await pool.query(
        `INSERT INTO background_jobs (job_type, payload_json) VALUES ($1, '{}'::jsonb) ON CONFLICT DO NOTHING`,
        [periodicType],
      );
      await pool.query(
        `INSERT INTO background_jobs (job_type, payload_json) VALUES ($1, '{}'::jsonb) ON CONFLICT DO NOTHING`,
        [periodicType],
      );
      const activePeriodicCount = await pool.query(
        `SELECT COUNT(*)::int AS c FROM background_jobs WHERE job_type = $1 AND status IN ('pending', 'running')`,
        [periodicType],
      );
      assert.equal(activePeriodicCount.rows[0].c, 1);
      await pool.query(
        `DELETE FROM background_jobs WHERE job_type = $1 AND status IN ('pending', 'running')`,
        [periodicType],
      );

      console.log(
        "[35/35] Section 0 DB integrity (H-8 org audit actor preservation, H-9/M-10 7-table Reaper & indexes, M-11 lease & periodic uniqueness) passed",
      );
    }

    console.log("ALL GATEWARD E2E REGRESSION TESTS PASSED!");
  } catch (err) {
    if (serverStderr.length > 0) {
      console.error("SERVER STDERR:\n" + serverStderr.join(""));
    }
    throw err;
  } finally {
    try {
      await clearMailpitMessages().catch(() => undefined);
      for (const tid of createdTransferIds) {
        for (let c = 0; c < 4; c++) {
          await s3
            .send(
              new DeleteObjectCommand({
                Bucket: S3_BUCKET,
                Key: `transfers/${tid}/chunk-${c}`,
              }),
            )
            .catch(() => undefined);
        }
      }
      await pool.query(`DELETE FROM rate_limits`).catch(() => undefined);
      await pool.query(`DELETE FROM pow_consumed_nonces`).catch(() => undefined);
      if (createdAbuseReportIds.length > 0) {
        await pool.query(
          `DELETE FROM abuse_reports WHERE id = ANY($1::uuid[])`,
          [createdAbuseReportIds],
        );
      }
      if (createdJobIds.length > 0) {
        await pool.query(
          `DELETE FROM background_jobs WHERE id = ANY($1::uuid[])`,
          [createdJobIds],
        );
      }
      if (createdStripeEventIds.length > 0) {
        await pool.query(
          `DELETE FROM billing_webhook_events WHERE event_id = ANY($1::text[])`,
          [createdStripeEventIds],
        );
      }
      if (createdTransferIds.length > 0) {
        await pool.query(
          `DELETE FROM audit_events WHERE transfer_id = ANY($1::uuid[])`,
          [createdTransferIds],
        );
        await pool.query(`DELETE FROM transfers WHERE id = ANY($1::uuid[])`, [
          createdTransferIds,
        ]);
      }
      if (createdDropboxIds.length > 0) {
        await pool.query(`DELETE FROM dropboxes WHERE id = ANY($1::uuid[])`, [
          createdDropboxIds,
        ]);
      }
      if (createdBatchIds.length > 0) {
        await pool.query(
          `DELETE FROM dispatch_batches WHERE id = ANY($1::uuid[])`,
          [createdBatchIds],
        );
      }
      if (createdRoomIds.length > 0) {
        await pool.query(`DELETE FROM exchange_rooms WHERE id = ANY($1::uuid[])`, [
          createdRoomIds,
        ]);
      }
      if (createdOrgIds.length > 0) {
        await pool.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [
          createdOrgIds,
        ]);
      }
      const allGovScopes = [...createdUserIds, ...createdOrgIds];
      if (allGovScopes.length > 0) {
        await pool.query(
          `DELETE FROM governance_audit_events WHERE scope_id = ANY($1::uuid[])`,
          [allGovScopes],
        );
      }
      if (createdUserIds.length > 0) {
        await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [
          createdUserIds,
        ]);
      }
    } catch (cleanupErr) {
      console.error("Cleanup warning:", cleanupErr);
    }
    await pool.end().catch(() => undefined);

    if (server.pid) {
      if (process.platform === "win32") {
        try {
          execSync(`taskkill /PID ${server.pid} /T /F`, { stdio: "ignore" });
        } catch {
          // ignore
        }
      } else {
        server.kill("SIGTERM");
      }
    }
  }
}

main().catch((err) => {
  console.error("E2E VERIFICATION FAILED:", err);
  process.exit(1);
});
