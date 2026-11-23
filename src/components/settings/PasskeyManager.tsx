"use client";

import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from "@simplewebauthn/browser";
import { useState } from "react";

export interface PasskeySummary {
  id: string;
  label: string | null;
  prfSupported: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

interface PasskeyManagerProps {
  initialPasskeys: PasskeySummary[];
}

export function PasskeyManager({ initialPasskeys }: PasskeyManagerProps) {
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>(initialPasskeys);
  const [label, setLabel] = useState("");
  const [isRegistering, setIsRegistering] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function refreshPasskeys() {
    const res = await fetch("/api/auth/passkeys");
    if (res.ok) {
      const data = (await res.json()) as { passkeys: PasskeySummary[] };
      setPasskeys(data.passkeys);
    }
  }

  async function handleRegisterPasskey(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsRegistering(true);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const optionsRes = await fetch("/api/auth/passkeys/register/options", {
        method: "POST",
      });
      if (!optionsRes.ok) {
        const err = (await optionsRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to request passkey options.");
      }

      const { challenge_id, options } = (await optionsRes.json()) as {
        challenge_id: string;
        options: PublicKeyCredentialCreationOptionsJSON;
      };

      const registrationResponse = await startRegistration({
        optionsJSON: options,
      });

      const verifyRes = await fetch("/api/auth/passkeys/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge_id,
          label: label.trim() || undefined,
          response: registrationResponse,
        }),
      });

      if (!verifyRes.ok) {
        const err = (await verifyRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Passkey verification failed.");
      }

      setLabel("");
      setStatusMessage("Passkey registered cleanly.");
      await refreshPasskeys();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Passkey registration cancelled.",
      );
    } finally {
      setIsRegistering(false);
    }
  }

  return (
    <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
      <div className="border-b border-border pb-4">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          WebAuthn Passkeys
        </p>
        <h2 className="mt-1 text-lg font-semibold text-zinc-50">
          Hardware &amp; Device Passkeys
        </h2>
        <p className="mt-1 text-xs text-zinc-400">
          Register a device passkey for passwordless sign-in. WebAuthn PRF key
          extension support is detected automatically when available.
        </p>
      </div>

      <form
        onSubmit={handleRegisterPasskey}
        className="mt-5 flex flex-col gap-3 sm:flex-row"
      >
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={80}
          disabled={isRegistering}
          placeholder="Device label (e.g., Workstation, YubiKey)"
          className="w-full rounded-md border border-border bg-canvas px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={isRegistering}
          className="shrink-0 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
        >
          {isRegistering ? "Waiting for Passkey..." : "Register Passkey"}
        </button>
      </form>

      {statusMessage && (
        <p className="mt-3 text-xs text-accent" role="status">
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p className="mt-3 text-xs text-danger" role="alert">
          {errorMessage}
        </p>
      )}

      <div className="mt-6 space-y-2.5">
        {passkeys.length === 0 ? (
          <p className="rounded border border-border bg-canvas p-4 font-mono text-xs text-muted">
            No passkeys registered yet.
          </p>
        ) : (
          passkeys.map((pk) => (
            <div
              key={pk.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-canvas px-4 py-3"
            >
              <div>
                <p className="text-sm font-medium text-zinc-100">
                  {pk.label || "Passkey"}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-muted">
                  Added {new Date(pk.createdAt).toLocaleDateString()}
                  {pk.lastUsedAt
                    ? ` · Last used ${new Date(pk.lastUsedAt).toLocaleDateString()}`
                    : ""}
                </p>
              </div>
              <span
                className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                  pk.prfSupported
                    ? "border-accent/40 bg-accent/10 text-accent"
                    : "border-border bg-elevated text-zinc-400"
                }`}
              >
                {pk.prfSupported ? "PRF READY" : "STANDARD"}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
