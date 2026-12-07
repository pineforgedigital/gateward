import { FileCheckIcon, KeyIcon, ShieldIcon } from "@/components/ui";

const ARCHITECTURE_STAGES = [
  {
    step: "01",
    title: "Encrypt before anything leaves your browser",
    summary:
      "Files, filenames, and intake answers are sealed locally in browser RAM using native Web Crypto AES-256-GCM chunks and per-member keys.",
    specs: [
      "5 MiB chunks with unique 96-bit IVs",
      "Isolated HKDF-SHA-256 metadata & payload keys",
      "X25519 recipient wraps & 600k PBKDF2 PINs",
    ],
    icon: "key" as const,
  },
  {
    step: "02",
    title: "Deliver through a blind ciphertext relay",
    summary:
      "Gateward and your BYOS storage see only opaque ciphertext blobs and UUIDs — never plaintext files, secrets, or #fragment decryption keys.",
    specs: [
      "URL #fragment keys never leave the client",
      "Split-Key Email unlocks KeyB after 6-digit OTP",
      "Stateless Web Crypto PoW + 5-strike lockout",
    ],
    icon: "shield" as const,
  },
  {
    step: "03",
    title: "Auto-shred on schedule with signed proof",
    summary:
      "Burn After Viewing, manual kill switches, or background sweeps delete storage objects and emit verifiable cryptographic proof.",
    specs: [
      "Ed25519 signed transfer & room receipts",
      "SHA-256 hash-chained audit & governance logs",
      "Offline verification in CLI or Verify Lab",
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
          className="h-5 w-5"
        >
          <path d="M12 4v18" />
          <path d="m7 17 5 5 5-5" />
        </svg>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="hidden items-center justify-center px-1 text-accent/60 md:flex"
    >
      <svg
        viewBox="0 0 28 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-6"
      >
        <path d="M4 12h19" />
        <path d="m17 6 6 6-6 6" />
      </svg>
    </div>
  );
}

function renderStageIcon(kind: "key" | "shield" | "file") {
  if (kind === "key") return <KeyIcon className="h-4 w-4 text-accent" />;
  if (kind === "shield") return <ShieldIcon className="h-4 w-4 text-sage-fg" />;
  return <FileCheckIcon className="h-4 w-4 text-bronze-fg" />;
}

const STAGE_STYLES = [
  {
    stepBg: "bg-accent-soft text-accent",
    iconBg: "border-accent/20 bg-accent-soft/60",
    dot: "bg-accent/70",
  },
  {
    stepBg: "bg-sage-soft text-sage-fg",
    iconBg: "border-sage/20 bg-sage-soft/60",
    dot: "bg-sage/70",
  },
  {
    stepBg: "bg-bronze-soft text-bronze-fg",
    iconBg: "border-bronze/20 bg-bronze-soft/60",
    dot: "bg-bronze/70",
  },
] as const;

export function ArchitectureDiagram() {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-stretch md:gap-2">
      {ARCHITECTURE_STAGES.map((stage, idx) => {
        const tone = STAGE_STYLES[idx % STAGE_STYLES.length]!;
        return (
        <div
          key={stage.step}
          className="flex flex-1 flex-col md:flex-row md:items-stretch md:gap-2"
        >
          <div className="gw-card-lift flex flex-1 flex-col justify-between rounded-2xl border border-border bg-surface p-6 gw-shadow-card">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-lg font-mono text-xs font-semibold ${tone.stepBg}`}
                >
                  {stage.step}
                </span>
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-lg border ${tone.iconBg}`}
                >
                  {renderStageIcon(stage.icon)}
                </span>
              </div>

              <h3 className="mt-5 font-display text-base font-semibold tracking-tight text-fg">
                {stage.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                {stage.summary}
              </p>
            </div>

            <ul className="mt-5 space-y-2 border-t border-border pt-4 text-xs text-muted">
              {stage.specs.map((spec) => (
                <li key={spec} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`}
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
        );
      })}
    </div>
  );
}
