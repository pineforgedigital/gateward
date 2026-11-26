import Link from "next/link";
import { AlertBanner, Badge, buttonStyles, Card } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const SOLUTIONS = [
  {
    segment: "CPA & Tax Advisory Firms",
    headline: "Zero-onboarding client tax, K-1 & document exchange",
    summary:
      "Replace insecure email attachments and bloated client portals. Send branded /u/[id] intake links or bi-directional /r/[id] Exchange Rooms so clients encrypt W-2s, 1099s, and schedules directly in their browser.",
    workflow: [
      "Create a Branded Team Dropbox or Exchange Room scoped to your advisory org and verified custom domain.",
      "Client browsers encrypt structured intake answers and files locally (wrapping independently to every partner's X25519 key).",
      "Inspect PDFs and tax scans inside Zero-Disk RAM Previews without leaving temp downloads behind.",
      "Revoke departing staff immediately so they lose decryption access on future drops and pending quorum approvals.",
    ],
    features: [
      "Branded Team Dropboxes",
      "Exchange Rooms (/r/[id])",
      "Structured Encrypted Intake",
    ],
  },
  {
    segment: "Dev Agencies & Managed Service Providers",
    headline: "Air-gapped credential, .env & SSH key handoffs",
    summary:
      "Stop pasting database passwords and production API keys into chat history. Deliver credentials via Two-Key Turn Split-Key Email, #fragment links, or automated CLI workflows with automatic self-destruct.",
    workflow: [
      "Compose a secret or multi-file .env bundle with Burn After Viewing, download budgets, or scheduled release embargos.",
      "Share via Split-Key Email Delivery: #KeyA travels in the link while KeyB unlocks only after a 6-digit recipient email OTP.",
      "Rely on the 15-second Undo-Send buffer before dispatch and instant Kill Switch burning + Ed25519 receipt if plans change.",
      "Automate deployments via scoped SHA-256 API keys, signed webhooks, and the zero-knowledge gateward CLI.",
    ],
    features: [
      "Split-Key Email + OTP",
      "5-Strike 2FA PIN Auto-Burn",
      "CLI & Signed Webhooks",
    ],
  },
  {
    segment: "Legal, Finance & M&A Teams",
    headline: "Quorum-governed diligence exchanges with verifiable proof",
    summary:
      "Exchange diligence packages, board memos, and wire instructions with M-of-N Shamir quorum approvals, BYOS S3/R2 buckets, strict 7-day retention ceilings, and signed shredding proof.",
    workflow: [
      "Require M-of-N GF(256) Shamir quorum approval on high-risk Team Dropboxes before any partner can unwrap the payload key.",
      "Verify coworker identities out-of-band using SHA-256 X25519 key fingerprints and versioned key rotation.",
      "Route ciphertext directly to your org's AES-GCM wrapped BYOS S3/R2 bucket behind a custom domain.",
      "Export Ed25519 shredding receipts and SHA-256 transfer/governance audit chains for offline verification in /verify.",
    ],
    features: [
      "M-of-N Shamir Quorum",
      "BYOS S3/R2 & Custom Domains",
      "Ed25519 Shredding Receipts",
    ],
  },
] as const;

export default async function SolutionsPage() {
  const session = await getCurrentSession();

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8 px-4 py-10 sm:px-6 sm:py-12">
      <Card padding="lg" className="sm:p-10">
        <Badge variant="accent" size="sm" dot>
          B2B Workflows
        </Badge>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
          Zero-knowledge handoffs built for client-facing teams.
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-fg-secondary sm:text-base">
          Gateward removes friction for external clients and recipients while
          keeping plaintext, keys, and filenames strictly inside the browser.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link
            href={session ? "/app" : "/signup"}
            className={buttonStyles({ variant: "primary", size: "lg" })}
          >
            {session ? "Open Workspace" : "Start Free"}
          </Link>
          <Link
            href="/verify"
            className={buttonStyles({ variant: "secondary", size: "lg" })}
          >
            Inspect Crypto Live (/verify)
          </Link>
          <Link
            href="/pricing"
            className={buttonStyles({ variant: "outline", size: "lg" })}
          >
            Compare Plans
          </Link>
        </div>
      </Card>

      <section className="space-y-6">
        {SOLUTIONS.map((sol) => (
          <Card key={sol.segment} padding="lg">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
              <div>
                <p className="font-mono text-xs font-medium tracking-widest text-accent uppercase">
                  {sol.segment}
                </p>
                <h2 className="mt-1 text-xl font-semibold text-fg">
                  {sol.headline}
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {sol.features.map((feat) => (
                  <Badge key={feat} variant="accent" size="sm">
                    {feat}
                  </Badge>
                ))}
              </div>
            </div>

            <p className="mt-4 text-sm leading-relaxed text-fg-secondary">
              {sol.summary}
            </p>

            <ol className="mt-5 grid gap-3 sm:grid-cols-2">
              {sol.workflow.map((step, idx) => (
                <li
                  key={step}
                  className="rounded-md border border-border bg-surface-subtle p-4 text-xs leading-relaxed text-fg-secondary"
                >
                  <span className="font-mono text-[11px] font-semibold text-accent">
                    0{idx + 1} ·{" "}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          </Card>
        ))}
      </section>

      <AlertBanner variant="info" title="Honest Architectural Scope">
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
      </AlertBanner>
    </div>
  );
}
