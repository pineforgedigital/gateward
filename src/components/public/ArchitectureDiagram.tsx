import { Badge, FileCheckIcon, KeyIcon, ShieldIcon } from "@/components/ui";

const ARCHITECTURE_STAGES = [
  {
    step: "Step 1",
    title: "Browser RAM encryption",
    badge: "Web Crypto only",
    summary:
      "Plaintext splits into 5 MiB AES-256-GCM chunks inside browser memory with unique 96-bit IVs and HKDF-isolated subkeys.",
    specs: [
      "256-bit MTK, roomKey & GF(256) Shamir quorum",
      "Filenames, MIME & intake prompts encrypted locally",
      "X25519 member wraps & 600k PBKDF2 2FA PINs",
    ],
    icon: "key" as const,
  },
  {
    step: "Step 2",
    title: "Blind ciphertext transit",
    badge: "Zero plaintext server",
    summary:
      "Only ciphertext chunks, opaque IDs, and public envelopes pass through Gateward or your BYOS S3/R2 bucket.",
    specs: [
      "URL #fragment keys never leave the client",
      "Split-Key Email releases KeyB after 6-digit OTP",
      "Zero-CAPTCHA Web Crypto PoW + 5-strike PIN lockout",
    ],
    icon: "shield" as const,
  },
  {
    step: "Step 3",
    title: "Cryptographic shredding & proof",
    badge: "7-day hard ceiling",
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

function StageConnector({
  orientation,
}: {
  orientation: "horizontal" | "vertical";
}) {
  if (orientation === "vertical") {
    return (
      <div
        aria-hidden="true"
        className="flex justify-center py-1 text-border-strong md:hidden"
      >
        <svg
          viewBox="0 0 24 28"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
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
      className="hidden items-center justify-center text-border-strong md:flex"
    >
      <svg
        viewBox="0 0 36 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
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
    <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-card sm:p-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-stretch md:gap-2">
        {ARCHITECTURE_STAGES.map((stage, idx) => (
          <div
            key={stage.step}
            className="flex flex-1 flex-col md:flex-row md:items-stretch md:gap-2"
          >
            <div className="flex flex-1 flex-col justify-between rounded-xl border border-border bg-surface-subtle p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-accent">
                    {renderStageIcon(stage.icon)}
                    <span>{stage.step}</span>
                  </span>
                  <Badge variant="neutral" size="sm">
                    {stage.badge}
                  </Badge>
                </div>

                <h3 className="mt-3.5 font-display text-base font-semibold tracking-tight text-fg">
                  {stage.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
                  {stage.summary}
                </p>
              </div>

              <ul className="mt-4 space-y-1.5 border-t border-border pt-3.5 text-xs text-muted">
                {stage.specs.map((spec) => (
                  <li key={spec} className="flex items-start gap-2">
                    <span
                      aria-hidden="true"
                      className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent"
                    />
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
