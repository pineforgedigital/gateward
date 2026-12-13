"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRightIcon,
  Button,
  EyeOffIcon,
  Input,
  KeyIcon,
  LockIcon,
  ShieldIcon,
} from "@/components/ui";

interface DemoPreset {
  readonly id: string;
  readonly label: string;
  readonly filename: string;
  readonly note: string;
}

const DEMO_PRESETS: readonly DemoPreset[] = [
  {
    id: "tax",
    label: "Tax Return",
    filename: "2026_Tax_Return_Signed.pdf",
    note: "Client EIN 84-2190482, ready for final review before April 15 filing.",
  },
  {
    id: "secret",
    label: "API Secret",
    filename: "prod_billing_env_secrets.txt",
    note: "STRIPE_WEBHOOK_SECRET=whsec_9f2a8c4e71b0d3a6 (rotate after deploy).",
  },
  {
    id: "personal",
    label: "Personal Login",
    filename: "bank_wire_and_pin.txt",
    note: "Routing 021000021, Account ending 4821. Call me to confirm before sending.",
  },
  {
    id: "wire",
    label: "Wire Instructions",
    filename: "Escrow_Closing_Wire_Sheet.pdf",
    note: "Confirm verbal callback on (414) 555-0194 before releasing funds.",
  },
];

interface EncryptedPreviewState {
  readonly keyFragment: string;
  readonly ivHex: string;
  readonly cipherPreview: string;
  readonly ciphertextBytes: number;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function LiveZeroKnowledgeDemo() {
  const [activePresetId, setActivePresetId] = useState<string>("tax");
  const [filename, setFilename] = useState<string>(DEMO_PRESETS[0]!.filename);
  const [note, setNote] = useState<string>(DEMO_PRESETS[0]!.note);
  const [keyVersion, setKeyVersion] = useState<number>(0);
  const [preview, setPreview] = useState<EncryptedPreviewState | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function encryptSample() {
      if (
        typeof window === "undefined" ||
        !window.crypto?.subtle ||
        !window.crypto?.getRandomValues
      ) {
        return;
      }

      const rawKey = window.crypto.getRandomValues(new Uint8Array(32));
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const payload = JSON.stringify({
        filename: filename.trim() || "untitled.txt",
        note,
      });
      const encoded = new TextEncoder().encode(payload);

      try {
        const aesKey = await window.crypto.subtle.importKey(
          "raw",
          rawKey,
          { name: "AES-GCM" },
          false,
          ["encrypt"],
        );
        const cipherBuffer = await window.crypto.subtle.encrypt(
          { name: "AES-GCM", iv },
          aesKey,
          encoded,
        );
        const cipherBytes = new Uint8Array(cipherBuffer);

        if (!cancelled) {
          const fragmentFull = toBase64Url(rawKey);
          const cipherFull = toBase64Url(cipherBytes);
          setPreview({
            keyFragment: `${fragmentFull.slice(0, 14)}…${fragmentFull.slice(-8)}`,
            ivHex: toHex(iv),
            cipherPreview: `${cipherFull.slice(0, 44)}…`,
            ciphertextBytes: cipherBytes.byteLength,
          });
        }
      } finally {
        rawKey.fill(0);
      }
    }

    const handle = window.setTimeout(() => {
      void encryptSample();
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [filename, note, keyVersion]);

  function handleSelectPreset(preset: DemoPreset) {
    setActivePresetId(preset.id);
    setFilename(preset.filename);
    setNote(preset.note);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Choose sample payload"
          className="flex flex-wrap items-center gap-2"
        >
          {DEMO_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectPreset(preset)}
                className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-accent bg-accent-soft text-accent"
                    : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:text-fg"
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          leftIcon={<KeyIcon className="h-3.5 w-3.5" />}
          onClick={() => setKeyVersion((v) => v + 1)}
        >
          Generate fresh key
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Left: Browser side (Plaintext + #fragment key) */}
        <div className="flex min-w-0 flex-col justify-between rounded-2xl border border-border bg-surface p-6 gw-shadow-card">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                  <LockIcon className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="font-display text-sm font-semibold text-fg">
                    1. Inside your browser
                  </h3>
                  <p className="text-[11px] text-muted">
                    Type anything below. Web Crypto encrypts locally in real time.
                  </p>
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-sage-soft px-2.5 py-0.5 text-[11px] font-medium text-sage-fg">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-sage"
                />
                <span>Your device only</span>
              </span>
            </div>

            <div className="mt-4 space-y-3">
              <Input
                label="Sample filename"
                value={filename}
                maxLength={100}
                onChange={(e) => {
                  setActivePresetId("");
                  setFilename(e.target.value);
                }}
              />

              <div className="space-y-1.5">
                <label
                  htmlFor="zk-demo-note"
                  className="block text-xs font-medium text-fg-secondary"
                >
                  Sample secret note or file summary
                </label>
                <textarea
                  id="zk-demo-note"
                  rows={3}
                  maxLength={280}
                  value={note}
                  onChange={(e) => {
                    setActivePresetId("");
                    setNote(e.target.value);
                  }}
                  className="w-full rounded-lg border border-border bg-surface px-3.5 py-2 text-sm text-fg shadow-2xs transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15"
                />
              </div>
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-accent/25 bg-accent-soft/50 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-fg">
                Private share URL (unlock key stays after #)
              </span>
              <span className="shrink-0 text-[11px] font-medium text-accent">
                Never sent in HTTP
              </span>
            </div>
            <p className="mt-1.5 truncate font-mono text-[11px] text-fg-secondary">
              https://gateward.dev/d/8f3a9c2e#
              <span className="font-semibold text-accent">
                {preview?.keyFragment ?? "deriving-256-bit-key…"}
              </span>
            </p>
          </div>
        </div>

        {/* Right: Server side (Blind ciphertext only) */}
        <div className="flex min-w-0 flex-col justify-between rounded-2xl border border-border bg-canvas p-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-slate-accent">
                  <EyeOffIcon className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="font-display text-sm font-semibold text-fg">
                    2. What Gateward&apos;s server sees
                  </h3>
                  <p className="text-[11px] text-muted">
                    Scrambled AES-256-GCM ciphertext blocks with zero filename or key
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-medium text-fg-secondary">
                Blind storage
              </span>
            </div>

            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5">
                <dt className="text-muted">Filename seen by server</dt>
                <dd className="font-medium text-fg">
                  Encrypted blob (hidden)
                </dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5">
                <dt className="text-muted">Decryption key seen by server</dt>
                <dd className="font-medium text-fg">None (never transmitted)</dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5">
                <dt className="text-muted">96-bit random IV</dt>
                <dd className="break-all font-mono text-[11px] text-fg-secondary">
                  {preview?.ivHex ?? "…"}
                </dd>
              </div>
              <div
                key={preview?.ivHex ?? "init"}
                className="gw-animate-panel rounded-xl border border-border bg-surface px-3.5 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-muted">Encrypted ciphertext payload</dt>
                  <dd className="tabular-nums text-[11px] text-muted">
                    {preview ? `${preview.ciphertextBytes} bytes` : "…"}
                  </dd>
                </div>
                <p className="mt-1.5 break-all font-mono text-[11px] leading-relaxed text-fg-secondary">
                  {preview?.cipherPreview ??
                    "Running native Web Crypto AES-256-GCM encryption…"}
                </p>
              </div>
            </dl>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted">
              <ShieldIcon className="h-3.5 w-3.5 text-sage" />
              <span>Encrypted locally with zero server calls</span>
            </span>
            <Link
              href="/verify"
              className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
            >
              <span>Inspect tamper &amp; receipt proofs in Verification Tools</span>
              <ArrowRightIcon className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
