import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import { webcrypto } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { Pool } = require("pg");
const {
  S3Client,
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

async function deriveTransferKeys(mtk, transferUuid, pinKey) {
  let ikm = mtk;
  if (pinKey) {
    ikm = new Uint8Array(mtk.byteLength + pinKey.byteLength);
    ikm.set(mtk, 0);
    ikm.set(pinKey, mtk.byteLength);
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

async function wrapMtkForRecipient(mtk, recipientPubBytes, transferUuid) {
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
      salt: textEncoder.encode(transferUuid),
      info: textEncoder.encode("gateward-v1-mtk-wrap"),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const wrappedMtk = await encryptAesGcm(
    wrapKey,
    mtk,
    textEncoder.encode(transferUuid),
  );
  return { ephemeralPublicKey: ephPub, wrappedMtk };
}

async function unwrapMtkForRecipient(
  wrappedMtkBytes,
  ephPubBytes,
  recipientPrivPkcs8,
  transferUuid,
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
      salt: textEncoder.encode(transferUuid),
      info: textEncoder.encode("gateward-v1-mtk-wrap"),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  return decryptAesGcm(
    wrapKey,
    wrappedMtkBytes,
    textEncoder.encode(transferUuid),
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

async function assertS3Gone(s3, transferUuid) {
  let missing = false;
  try {
    await s3.send(
      new HeadObjectCommand({
        Bucket: S3_BUCKET,
        Key: `transfers/${transferUuid}/chunk-000000`,
      }),
    );
  } catch {
    missing = true;
  }
  assert.equal(missing, true, `Expected MinIO chunk for ${transferUuid} to be purged`);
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

  try {
    await waitForServerReady();
    console.log(`[1/8] Server ready at ${BASE_URL}`);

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
        headers: { "Content-Type": "application/json" },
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
    console.log("[2/8] Signup, ECDH account recovery & split-key login passed");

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

    assert.equal(
      (
        await anonReveal.req(`/api/transfers/${magicId}/confirm-burn`, {
          method: "POST",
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
    console.log("[3/8] Outbound magic link, bot-proof GET, & burn purge passed");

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
    console.log("[4/8] 2FA PIN reveal & 5-strike auto-burn lockout passed");

    // 4. B2B Branding + Inbound Dropbox + Branded /d & /u CSP Nonces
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
    console.log("[5/8] B2B branding, CSP nonces & inbound X25519 dropbox passed");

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
    assert.equal(
      (
        await bob.req(`/api/transfers/${cdId}/confirm-burn`, { method: "POST" })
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
    console.log("[6/8] Verified X25519 contacts, direct drop, & revocation 403 passed");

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
    console.log("[7/8] Sliding-window 429 rate limiting passed");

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
    console.log("[8/8] Public CSP headers & reaper cleanup passed");

    console.log("ALL GATEWARD E2E REGRESSION TESTS PASSED!");
  } catch (err) {
    if (serverStderr.length > 0) {
      console.error("SERVER STDERR:\n" + serverStderr.join(""));
    }
    throw err;
  } finally {
    try {
      for (const tid of createdTransferIds) {
        await s3
          .send(
            new DeleteObjectCommand({
              Bucket: S3_BUCKET,
              Key: `transfers/${tid}/chunk-000000`,
            }),
          )
          .catch(() => undefined);
      }
      await pool.query(`DELETE FROM rate_limits`).catch(() => undefined);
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
