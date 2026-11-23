import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy — Gateward",
  description:
    "How Gateward handles minimal operational metadata, salted IP hashing, automatic storage purging, and session cookies.",
};

export default function PrivacyPolicyPage() {
  return (
    <article className="space-y-6 rounded-lg border border-border bg-surface p-8 sm:p-10">
      <header className="border-b border-border pb-6">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Data Minimization &amp; Zero-Knowledge
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl">
          Privacy Policy
        </h1>
        <p className="mt-2 font-mono text-xs text-muted">
          Pineforge Digital LLC · Effective November 2026
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-zinc-100">
          1. What Gateward Never Collects or Sees
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          Because Gateward performs all payload encryption and key wrapping
          strictly inside your browser using the Web Crypto API, Pineforge
          Digital LLC never receives or stores:
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-zinc-400">
          <li>Plaintext secrets, notes, or file contents.</li>
          <li>Original filenames or MIME types (encrypted inside client metadata).</li>
          <li>
            Magic-link decryption keys (transmitted solely in URL{" "}
            <span className="font-mono text-zinc-200">#fragments</span>).
          </li>
          <li>
            Raw account passwords, raw transfer PINs, or unwrapped X25519
            private keys.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-zinc-100">
          2. Minimal Metadata We Process
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-zinc-400">
          <li>
            <strong>Account Records:</strong> Your email address, client-derived
            authentication verifier hash (Argon2id), WebAuthn Passkey credential
            metadata, X25519 public key, and client-encrypted private key blobs.
          </li>
          <li>
            <strong>Transfer Envelope Metadata:</strong> Transfer UUIDs, direction
            (<span className="font-mono text-zinc-200">outbound_link</span>,{" "}
            <span className="font-mono text-zinc-200">inbound_dropbox</span>, or{" "}
            <span className="font-mono text-zinc-200">contact_drop</span>),
            encrypted chunk counts, total encrypted byte length, download
            counters, and expiration timestamps.
          </li>
          <li>
            <strong>Optional B2B Portal Branding:</strong> Organization display
            name, validated raster logo data URI (PNG/JPEG/WebP), and hex accent
            color configured in Account Settings.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-zinc-100">
          3. Automatic Storage Purging &amp; Ephemeral Retention
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          Encrypted chunks reside in object storage only until a recipient
          completes a <em>Burn After Viewing</em> download, you trigger the
          manual Kill Switch, or the configured TTL expires (maximum 7 days). A
          background reaper sweeps expired transfers and abandoned pending slots
          to permanently remove ciphertext chunks from storage.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-zinc-100">
          4. Salted IP Hashing (Zero Raw IP Addresses)
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          To populate your transfer audit log and enforce sliding-window rate
          limits against brute-force attacks, Gateward computes a one-way{" "}
          <span className="font-mono text-zinc-200">HMAC-SHA-256</span> digest
          of the request IP using a server-side secret pepper. Raw IP addresses
          are never written to{" "}
          <span className="font-mono text-zinc-200">audit_events</span> or{" "}
          <span className="font-mono text-zinc-200">rate_limits</span>, and
          expired rate-limit records are purged automatically.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-zinc-100">
          5. Cookies &amp; Absence of Third-Party Trackers
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          Gateward uses a single strictly necessary{" "}
          <span className="font-mono text-zinc-200">HttpOnly</span>,{" "}
          <span className="font-mono text-zinc-200">SameSite=Lax</span> session
          cookie (<span className="font-mono text-zinc-200">gw_session</span>) for
          authenticated sender accounts. Accountless recipients viewing{" "}
          <span className="font-mono text-zinc-200">/d/[id]</span> or uploading
          to <span className="font-mono text-zinc-200">/u/[id]</span> require no
          account cookies. We run zero advertising networks, zero third-party
          analytics scripts, and block external tracking images via strict
          Content Security Policy rules.
        </p>
      </section>

      <section className="space-y-2 border-t border-border pt-5">
        <h2 className="text-base font-semibold text-zinc-100">
          6. Operator &amp; Related Documentation
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          Gateward is developed and operated by{" "}
          <strong>Pineforge Digital LLC</strong>. See also our{" "}
          <Link
            href="/legal/terms"
            className="text-accent underline hover:text-emerald-300"
          >
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link
            href="/security"
            className="text-accent underline hover:text-emerald-300"
          >
            Security Architecture
          </Link>
          .
        </p>
      </section>
    </article>
  );
}
