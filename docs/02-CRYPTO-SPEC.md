# Gateward — Cryptography & Key Lifecycle Specification

- **Document:** `02-CRYPTO-SPEC.md`
- **Version:** 1.0
- **Scope:** Client-side zero-knowledge encryption, chunked streaming, key exchange, and account key recovery.

---

## 1. Core Security Principles

1. **Zero-Knowledge Boundary:** Plaintext secrets, file contents, original filenames, MIME types, and decryption keys must **never** be transmitted to Gateward servers.
2. **Native Web Crypto API Only:** All browser cryptographic operations must use `window.crypto.subtle` and `window.crypto.getRandomValues()`. Third-party JavaScript cryptography libraries are prohibited unless explicitly approved.
3. **Authenticated Encryption Everywhere:** All ciphertexts must use **AES-256-GCM** with Additional Authenticated Data (AAD) to prevent tampering, chunk reordering, or truncation attacks.
4. **No Key Reuse:** Every transfer generates a fresh, cryptographically random 256-bit Master Transfer Key (`MTK`). Every chunk uses a unique 96-bit IV/nonce.

---

## 2. Approved Cryptographic Primitives

| Function | Algorithm | Parameters | Where Used |
| :--- | :--- | :--- | :--- |
| **Symmetric Encryption** | AES-256-GCM | 256-bit key, 96-bit IV, 128-bit auth tag | File chunks, text secrets, metadata, key wrapping |
| **Key Derivation (KDF)** | HKDF-SHA-256 | 256-bit output | Deriving isolated subkeys from a Master Transfer Key |
| **Password KDF (Client)** | PBKDF2-HMAC-SHA-256 | 600,000 iterations, 128-bit random salt | Wrapping account private keys & optional PIN key-mixing |
| **Asymmetric Key Exchange** | X25519 (ECDH) | 256-bit Curve25519 | Inbound Encrypted Dropboxes & Verified Contacts |
| **Password Hashing (Server)** | Argon2id | OWASP baseline (m=46 MiB, t=1, p=1 or higher) | Server-side login auth verifier & PIN verifier |
| **Audit IP Hashing** | HMAC-SHA-256 | Rotating server-side secret pepper | Salted IP hashing in `audit_events` |
| **Transport Security** | TLS 1.3 | Hybrid `X25519MLKEM768` key exchange | All client-to-server & storage traffic |

---

## 3. Outbound Accountless Magic Links (Q1 Core)

### 3.1 Key Generation & Subkey Derivation
When a sender initiates a transfer:
1. Generate a random 32-byte **Master Transfer Key (`MTK`)** via `crypto.getRandomValues(new Uint8Array(32))`.
2. Encode `MTK` as **Base64URL** (no padding) for the URL fragment:
   ```text
   https://gateward.dev/d/<transfer_uuid>#<base64url_MTK>
   ```

---

## 4. Source of Truth

This file is a high-level summary of Gateward's cryptographic principles. For the complete, authoritative wire protocol (chunk headers, AAD layouts, HKDF info labels, X25519 envelopes, Shamir `GF(256)` quorum sharing, Exchange Room tokens, Ed25519 shredding receipts, and frozen golden test vectors), see [`docs/PROTOCOL.md`](PROTOCOL.md).