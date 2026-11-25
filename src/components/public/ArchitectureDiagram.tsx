import { Badge, FileCheckIcon, KeyIcon, ShieldIcon } from "@/components/ui";

const ARCHITECTURE_STAGES = [
  {
    step: "01",
    title: "Browser RAM Encryption",
    badge: "Web Crypto Only",
    accentBorder: "border-accent/40",
    summary:
      "Plaintext splits into 5 MiB AES-256-GCM chunks inside browser memory with unique 96-bit IVs and HKDF-isolated subkeys.",
    specs: [
      "256-bit MTK / roomKey / GF(256) Shamir quorum",
      "Filenames, MIME & intake prompts encrypted locally",
      "X25519 member wraps & 600k PBKDF2 2FA PINs",
    ],
    icon: "key" as const,
  },
  {
    step: "02",
    title: "Blind Ciphertext Transit",
    badge: "Zero Plaintext Server",
    accentBorder: "border-border-strong",
    summary:
      "Only ciphertext chunks, opaque UUIDs, and public envelopes pass through Gateward or your BYOS S3/R2 bucket.",
    specs: [
      "#fragment keys stay client-side (no-referrer)",
      "Split-Key Email releases KeyB only after 6-digit OTP",
      "Zero-CAPTCHA Web Crypto PoW + 5-strike PIN lockout",
    ],
    icon: "shield" as const,
  },
  {
    step: "03",
    title: "Cryptographic Shredding & Proof",
    badge: "7d Hard Ceiling",
    accentBorder: "border-accent/40",
    summary:
      "Burn After Viewing, Kill Switch, or reaper sweeps permanently delete storage chunks and issue signed proof.",
    specs: [
      "Ed25519 signed transfer & room shredding receipts",
      "Per-user & org SHA-256 hash-chained audit logs",
      "Offline verification in CLI or zero-network /verify",
    ],
    icon: "file" as const,
  },
] as const;

function StageConnector({ orientation }: { orientation: "horizontal" | "vertical" }) {
  if (orientation === "vertical") {
    return (
      <div
        aria-hidden="true"
        className="flex justify-center py-1 text-accent md:hidden"
      >
        <svg
          viewBox="0 0 24 28"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-6 w-6"
        >
          <path d="M12 3v20" />
          <path d="m7 18 5 5 5-5" />
        </svg>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="hidden items-center justify-center text-accent md:flex"
    >
      <svg
        viewBox="0 0 36 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-6 w-8"
      >
        <path d="M3 12h28" />
        <path d="m24 6 7 6-7 6" />
      </svg>
    </div>
  );
}

function renderStageIcon(kind: "key" | "shield" | "file") {
  if (kind === "key") return <KeyIcon className="h-4 w-4 text-accent" />;
  if (kind === "shield") return <ShieldIcon className="h-4 w-4 text-accent" />;
  return <FileCheckIcon className="h-4 w-4 text-accent" />;
}

export function ArchitectureDiagram() {
  return (
    <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-stretch md:gap-2">
        {ARCHITECTURE_STAGES.map((stage, idx) => (
          <div
            key={stage.step}
            className="flex flex-1 flex-col md:flex-row md:items-stretch md:gap-2"
          >
            <div
              className={`flex flex-1 flex-col justify-between rounded-md border ${stage.accentBorder} bg-surface-subtle p-5`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-accent">
                    {renderStageIcon(stage.icon)}
                    <span>STEP {stage.step}</span>
                  </span>
                  <Badge variant="neutral" size="sm">
                    {stage.badge}
                  </Badge>
                </div>

                <h3 className="mt-3 text-base font-semibold text-fg">
                  {stage.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
                  {stage.summary}
                </p>
              </div>

              <ul className="mt-4 space-y-1.5 border-t border-border pt-3 font-mono text-[11px] text-muted">
                {stage.specs.map((spec) => (
                  <li key={spec} className="flex items-start gap-2">
                    <span aria-hidden="true" className="text-accent">
                      +
                    </span>
                    <span>{spec}</span>
                  </li>
                ))}
              </ul>
            </div>

            {idx < ARCHITECTURE_STAGES.length - 1 && (
              <>
                <StageConnector orientation="horizontal" />
                <StageConnector orientation="vertical" />
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
