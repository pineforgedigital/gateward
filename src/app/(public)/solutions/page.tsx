import Link from "next/link";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const SOLUTIONS = [
  {
    segment: "CPA & Tax Advisory Firms",
    headline: "Zero-onboarding client tax & K-1 intake",
    summary:
      "Replace insecure email attachments and bloated client portals. Send one branded /u/[id] link so clients encrypt W-2s, 1099s, and schedules directly in their browser.",
    workflow: [
      "Create a Branded Team Dropbox scoped to your tax advisory org.",
      "Client browsers wrap each upload independently to every active partner's X25519 key (zero client login required).",
      "Inspect PDFs and tax scans inside Zero-Disk RAM Previews without leaving temp downloads behind.",
      "Revoke departing staff immediately so they lose decryption access on future and existing team submissions.",
    ],
    features: ["Branded Team Dropboxes", "Multi-File Bundles", "Zero-Disk RAM Preview"],
  },
  {
    segment: "Dev Agencies & Managed Service Providers",
    headline: "Air-gapped credential, .env & SSH key handoffs",
    summary:
      "Stop pasting database passwords and production API keys into Slack history. Deliver credentials via Two-Key Turn Split-Key Email or #fragment links with automatic self-destruct.",
    workflow: [
      "Compose a secret or multi-file .env bundle with Burn After Viewing (single reveal) and optional 2FA PIN.",
      "Share via Split-Key Email Delivery: #KeyA travels in the link while KeyB unlocks only after a 6-digit recipient email OTP.",
      "Rely on the 15-second Undo-Send buffer before dispatch and instant Kill Switch burning if a handoff changes.",
      "Prevent Slack/Teams preview bots from burning links with explicit POST-only reveal.",
    ],
    features: ["Split-Key Email + OTP", "15s Undo-Send", "5-Strike 2FA PIN Auto-Burn"],
  },
  {
    segment: "Legal, Finance & M&A Teams",
    headline: "Cryptographically auditable due-diligence exchanges",
    summary:
      "Exchange diligence packages, board memos, and wire instructions with multi-member team access, strict 7-day retention ceilings, and verifiable audit trails.",
    workflow: [
      "Enforce Team RBAC roles (Owner / Admin / Member) with sole-owner protection and 10-seat governance.",
      "Verify partner identities out-of-band using SHA-256 X25519 key fingerprints for direct contact drops.",
      "Export CSV/JSON audit logs with salted-IP hashes and verify the entire SHA-256 chain offline in /verify.",
      "Guarantee automatic Layer 1/2/3 MinIO/R2 ciphertext and envelope shredding within 7 days max.",
    ],
    features: ["SHA-256 Audit Chain Export", "Organizations & RBAC", "Envelope Shredding"],
  },
] as const;

export default async function SolutionsPage() {
  const session = await getCurrentSession();

  return (
    <div className="space-y-10">
      <section className="rounded-lg border border-border bg-surface p-8 sm:p-10">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          B2B Workflows
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">
          Zero-knowledge handoffs built for client-facing teams.
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-zinc-400 sm:text-base">
          Gateward removes friction for external clients and recipients while
          keeping plaintext, keys, and filenames strictly inside the browser.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link
            href={session ? "/app" : "/signup"}
            className="rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
          >
            {session ? "Open Workspace" : "Start Free"}
          </Link>
          <Link
            href="/verify"
            className="rounded-md border border-border bg-elevated px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-accent/60 hover:text-accent"
          >
            Inspect Crypto Live (/verify)
          </Link>
          <Link
            href="/pricing"
            className="rounded-md border border-border bg-canvas px-4 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:border-zinc-500"
          >
            Compare Plans
          </Link>
        </div>
      </section>

      <section className="space-y-6">
        {SOLUTIONS.map((sol) => (
          <article
            key={sol.segment}
            className="rounded-lg border border-border bg-surface p-6 sm:p-8"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
              <div>
                <p className="font-mono text-xs tracking-widest text-accent uppercase">
                  {sol.segment}
                </p>
                <h2 className="mt-1 text-xl font-semibold text-zinc-50">
                  {sol.headline}
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {sol.features.map((feat) => (
                  <span
                    key={feat}
                    className="rounded border border-accent/30 bg-accent/10 px-2.5 py-1 font-mono text-[11px] text-accent"
                  >
                    {feat}
                  </span>
                ))}
              </div>
            </div>

            <p className="mt-4 text-sm leading-relaxed text-zinc-300">
              {sol.summary}
            </p>

            <ol className="mt-5 grid gap-3 sm:grid-cols-2">
              {sol.workflow.map((step, idx) => (
                <li
                  key={step}
                  className="rounded-md border border-border bg-canvas p-4 text-xs leading-relaxed text-zinc-300"
                >
                  <span className="font-mono text-[11px] font-semibold text-accent">
                    0{idx + 1} ·{" "}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          </article>
        ))}
      </section>

      <section className="rounded-lg border border-border bg-surface p-6 text-xs leading-relaxed text-zinc-400">
        <p className="font-mono text-[11px] tracking-widest text-muted uppercase">
          Honest Architectural Scope
        </p>
        <p className="mt-2">
          Gateward is an ephemeral armored truck for active file and secret
          transfers — every payload auto-expires within 7 days max. It is
          intentionally not a long-term password vault or HIPAA-certified
          electronic health record store. Review full cryptographic boundaries on{" "}
          <Link href="/security" className="text-accent underline">
            /security
          </Link>{" "}
          or test every primitive live inside{" "}
          <Link href="/verify" className="text-accent underline">
            /verify
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
