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
      "Gateward and your BYOS storage see only opaque ciphertext blobs and UUIDs, never plaintext files, secrets, or #fragment decryption keys.",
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
      "Offline verification in CLI or Verification Tools",
    ],
    icon: "file" as const,
  },
] as const;

function renderStageIcon(kind: "key" | "shield" | "file") {
  if (kind === "key") return <KeyIcon className="h-4 w-4" />;
  if (kind === "shield") return <ShieldIcon className="h-4 w-4" />;
  return <FileCheckIcon className="h-4 w-4" />;
}

export function ArchitectureDiagram() {
  return (
    <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card md:grid-cols-3 md:divide-x md:divide-y-0">
      {ARCHITECTURE_STAGES.map((stage) => (
        <div
          key={stage.step}
          className="flex flex-1 flex-col justify-between p-6 sm:p-7"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-accent/20 bg-accent-soft font-mono text-xs font-semibold tabular-nums text-accent">
                {stage.step}
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-accent/15 bg-accent-soft/75 text-accent">
                {renderStageIcon(stage.icon)}
              </span>
            </div>

            <h3 className="mt-5 font-display text-base font-semibold tracking-[-0.015em] text-fg">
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
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                />
                <span>{spec}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
