import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Card } from "@/components/ui";

export const metadata: Metadata = {
  title: "Privacy Policy — Gateward",
  description:
    "How Gateward handles minimal operational metadata, salted IP hashing, automatic storage purging, and session cookies.",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-12">
      <Card padding="lg" className="sm:p-10">
      <article className="space-y-6">
        <header className="border-b border-border pb-6">
          <Badge variant="accent" size="sm">
            Data Minimization &amp; Zero-Knowledge
          </Badge>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
            Privacy Policy
          </h1>
          <p className="mt-2 font-mono text-xs text-muted">
            Pineforge Digital LLC · Effective November 2026
          </p>
        </header>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            1. What Gateward Never Collects or Sees
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            Because Gateward performs all payload encryption and key wrapping
            strictly inside your browser using the Web Crypto API, Pineforge
            Digital LLC never receives or stores:
          </p>
          <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-fg-secondary">
            <li>Plaintext secrets, notes, or file contents.</li>
            <li>
              Original filenames, MIME types, or File Request intake responses
              (encrypted inside client metadata).
            </li>
            <li>
              Private link or Client Room decryption keys (transmitted solely in
              URL <span className="font-mono text-fg">#fragments</span>).
            </li>
            <li>
              Raw account passwords, raw transfer PINs, or unwrapped X25519
              private keys.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            2. Minimal Metadata We Process
          </h2>
          <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-fg-secondary">
            <li>
              <strong>Account Records:</strong> Your email address,
              client-derived authentication verifier hash (Argon2id), WebAuthn
              Passkey credential metadata, X25519 public key, and
              client-encrypted private key blobs.
            </li>
            <li>
              <strong>Transfer &amp; Room Envelope Metadata:</strong> Transfer
              and room UUIDs, direction (
              <span className="font-mono text-fg">outbound_link</span>,{" "}
              <span className="font-mono text-fg">inbound_dropbox</span>, or{" "}
              <span className="font-mono text-fg">contact_drop</span>),
              encrypted chunk counts, total encrypted byte length, download
              counters, and expiration timestamps.
            </li>
            <li>
              <strong>Optional B2B Portal Branding:</strong> Organization display
              name, validated raster logo data URI (PNG/JPEG/WebP), and hex
              accent color configured in Account or Team Settings.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            3. Automatic Storage Purging, Ephemeral Retention &amp; Backups
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            Encrypted chunks reside in object storage only until a recipient
            completes a <em>Delete after viewing</em> download, exhausts the
            download budget, you trigger the manual Kill Switch, or the
            configured timer expires (default 24 hours; up to 7 days on Free,
            up to 30 days on Pro and Team). A background reaper sweeps expired
            transfers, Client Rooms, and abandoned pending slots to permanently
            remove ciphertext chunks from storage.
          </p>
          <p className="text-xs leading-relaxed text-fg-secondary">
            To guarantee true ephemerality, Gateward maintains{" "}
            <strong>zero backups and zero object versioning</strong> on
            encrypted object storage (Cloudflare R2) — once a transfer is burned
            or expired, its ciphertext chunks cannot be restored from storage
            snapshots. For operational reliability, metadata-only PostgreSQL
            retains <strong>7-day rolling backups</strong> containing zero
            plaintext files, zero filenames, and zero decryption keys.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            4. Salted IP Hashing (Zero Raw IP Addresses)
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            To populate your transfer/governance audit log and enforce
            sliding-window rate limits against brute-force attacks, Gateward
            computes a one-way{" "}
            <span className="font-mono text-fg">HMAC-SHA-256</span> digest of
            the request IP using a server-side secret pepper. Raw IP addresses
            are never written to{" "}
            <span className="font-mono text-fg">audit_events</span>,{" "}
            <span className="font-mono text-fg">governance_audit_events</span>,
            or <span className="font-mono text-fg">rate_limits</span>, and
            expired rate-limit records are purged automatically.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            5. Cookies &amp; Absence of Third-Party Trackers
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            Gateward uses one strictly necessary{" "}
            <span className="font-mono text-fg">HttpOnly</span>,{" "}
            <span className="font-mono text-fg">SameSite=Lax</span> session
            cookie (<span className="font-mono text-fg">gw_session</span>) for
            authenticated sender accounts, plus one strictly functional UI
            preference cookie (<span className="font-mono text-fg">gw_sidebar</span>)
            containing zero user identifiers. Accountless recipients viewing{" "}
            <span className="font-mono text-fg">/d/[id]</span>, uploading to{" "}
            <span className="font-mono text-fg">/u/[id]</span>, or exchanging in{" "}
            <span className="font-mono text-fg">/r/[id]</span> require no
            account cookies. We run zero advertising networks, zero third-party
            analytics scripts, and block external tracking images via strict
            Content Security Policy rules.
          </p>
        </section>

        <section className="space-y-2 border-t border-border pt-5">
          <h2 className="text-base font-semibold text-fg">
            6. Operator, Contact &amp; Related Documentation
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            Gateward is developed and operated by{" "}
            <strong>Pineforge Digital LLC</strong>. Contact{" "}
            <a
              href="mailto:support@gateward.dev"
              className="text-accent underline"
            >
              support@gateward.dev
            </a>{" "}
            for privacy or account questions, or{" "}
            <a
              href="mailto:security@gateward.dev"
              className="text-accent underline"
            >
              security@gateward.dev
            </a>{" "}
            for security disclosures. See also our{" "}
            <Link href="/legal/terms" className="text-accent underline">
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link href="/security" className="text-accent underline">
              Security Architecture
            </Link>
            .
          </p>
        </section>
      </article>
      </Card>
    </div>
  );
}
