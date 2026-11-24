"use client";

import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from "@simplewebauthn/browser";
import { useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  decodeBase64Url,
  deriveSplitPasswordRawKek,
  encodeBase64Url,
  generatePrfSalt,
  unwrapPrivateKeyWithKek,
  wrapVaultBundleWithPrf,
} from "@/lib/crypto";

export interface PasskeySummary {
  id: string;
  label: string | null;
  prfSupported: boolean;
  prfEnrolled: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

interface PasskeyManagerProps {
  initialPasskeys: PasskeySummary[];
}

interface PrfExtensionOutputs {
  prf?: {
    enabled?: boolean;
    results?: {
      first?: ArrayBuffer;
    };
  };
}

export function PasskeyManager({ initialPasskeys }: PasskeyManagerProps) {
  const { userId, accountKeys, refreshPrfPasskeys } = useVaultKey();
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>(initialPasskeys);
  const [label, setLabel] = useState("");
  const [isRegistering, setIsRegistering] = useState(false);

  const [enrollingCredId, setEnrollingCredId] = useState<string | null>(null);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busyPrfCredId, setBusyPrfCredId] = useState<string | null>(null);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function refreshPasskeys() {
    const res = await fetch("/api/auth/passkeys", { cache: "no-store" });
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

  async function handleEnrollPrf(
    credentialId: string,
    e: React.FormEvent<HTMLFormElement>,
  ) {
    e.preventDefault();
    if (!confirmPassword || !userId || !accountKeys?.kdfSalt) return;

    if (
      typeof window === "undefined" ||
      !window.PublicKeyCredential ||
      !navigator.credentials
    ) {
      setErrorMessage("WebAuthn PRF requires a modern WebAuthn-capable browser.");
      return;
    }

    setBusyPrfCredId(credentialId);
    setStatusMessage(null);
    setErrorMessage(null);

    let rawKek: Uint8Array<ArrayBuffer> | null = null;
    let privateKeyPkcs8: Uint8Array<ArrayBuffer> | null = null;
    let prfOutput: Uint8Array<ArrayBuffer> | null = null;

    try {
      // 1. Verify account password locally by unwrapping KEK + X25519 private key.
      const kdfSalt = decodeBase64Url(accountKeys.kdfSalt);
      const splitKeys = await deriveSplitPasswordRawKek(
        confirmPassword,
        kdfSalt,
      );
      rawKek = splitKeys.rawKek;
      try {
        privateKeyPkcs8 = await unwrapPrivateKeyWithKek(
          decodeBase64Url(accountKeys.encryptedPrivateKey),
          splitKeys.kek,
        );
      } catch {
        throw new Error(
          "Account password could not unwrap your identity key. Check your password.",
        );
      }

      // 2. Prompt authenticator with per-credential random 32-byte PRF salt.
      const prfSalt = generatePrfSalt();
      const challenge = globalThis.crypto.getRandomValues(new Uint8Array(32));

      const assertion = (await navigator.credentials.get({
        publicKey: {
          challenge,
          allowCredentials: [
            {
              id: decodeBase64Url(credentialId),
              type: "public-key",
            },
          ],
          userVerification: "required",
          extensions: {
            prf: {
              eval: {
                first: prfSalt,
              },
            },
          } as unknown as AuthenticationExtensionsClientInputs,
        },
      })) as PublicKeyCredential | null;

      if (!assertion) {
        throw new Error("Biometric passkey confirmation was cancelled.");
      }

      const ext = assertion.getClientExtensionResults() as PrfExtensionOutputs;
      const firstResult = ext?.prf?.results?.first;
      if (!firstResult) {
        throw new Error(
          "This passkey or browser does not support WebAuthn PRF key derivation.",
        );
      }

      prfOutput = new Uint8Array(firstResult);
      const wrappedVaultKey = await wrapVaultBundleWithPrf({
        rawKek,
        privateKeyPkcs8,
        prfOutput,
        prfSalt,
        userId,
        credentialId,
      });

      const enrollRes = await fetch("/api/auth/passkeys/prf/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          credential_id: credentialId,
          prf_salt: encodeBase64Url(prfSalt),
          prf_wrapped_vault_key: encodeBase64Url(wrappedVaultKey),
        }),
      });
      const enrollJson = (await enrollRes.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!enrollRes.ok) {
        throw new Error(
          enrollJson?.error ?? "Failed to save PRF vault enrollment.",
        );
      }

      setEnrollingCredId(null);
      setConfirmPassword("");
      await Promise.all([refreshPasskeys(), refreshPrfPasskeys()]);
      setStatusMessage(
        "Biometric Vault Unlock enabled. You can now unlock both your X25519 key and label KEK in one passkey tap.",
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to enable Biometric Vault Unlock.",
      );
    } finally {
      if (rawKek) rawKek.fill(0);
      if (privateKeyPkcs8) privateKeyPkcs8.fill(0);
      if (prfOutput) prfOutput.fill(0);
      setBusyPrfCredId(null);
    }
  }

  async function handleDisablePrf(credentialId: string) {
    setBusyPrfCredId(credentialId);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/auth/passkeys/prf/enroll", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential_id: credentialId }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(
          data?.error ?? "Failed to disable Biometric Vault Unlock.",
        );
      }
      await Promise.all([refreshPasskeys(), refreshPrfPasskeys()]);
      setStatusMessage("Biometric Vault Unlock disabled for this passkey.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to disable Biometric Vault Unlock.",
      );
    } finally {
      setBusyPrfCredId(null);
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
          Register a device passkey for passwordless sign-in, and optionally
          enroll WebAuthn PRF Biometric Vault Unlock to unwrap your X25519
          identity key and label KEK in one tap.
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

      <div className="mt-6 space-y-3">
        {passkeys.length === 0 ? (
          <p className="rounded border border-border bg-canvas p-4 font-mono text-xs text-muted">
            No passkeys registered yet.
          </p>
        ) : (
          passkeys.map((pk) => {
            const isExpanded = enrollingCredId === pk.id;
            const isBusy = busyPrfCredId === pk.id;

            return (
              <div
                key={pk.id}
                className="space-y-3 rounded border border-border bg-canvas px-4 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-zinc-100">
                        {pk.label || "Passkey"}
                      </p>
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                          pk.prfEnrolled
                            ? "border-accent/40 bg-accent/10 text-accent"
                            : pk.prfSupported
                              ? "border-sky-500/40 bg-sky-500/10 text-sky-300"
                              : "border-border bg-elevated text-zinc-400"
                        }`}
                      >
                        {pk.prfEnrolled
                          ? "PRF VAULT ACTIVE"
                          : pk.prfSupported
                            ? "PRF READY"
                            : "STANDARD"}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-muted">
                      Added {new Date(pk.createdAt).toLocaleDateString()}
                      {pk.lastUsedAt
                        ? ` · Last used ${new Date(pk.lastUsedAt).toLocaleDateString()}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {pk.prfEnrolled ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDisablePrf(pk.id)}
                        className="rounded border border-danger/40 bg-danger/10 px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger/20 disabled:opacity-40"
                      >
                        {isBusy ? "Disabling..." : "Disable Vault Unlock"}
                      </button>
                    ) : (
                      accountKeys?.kdfSalt && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setEnrollingCredId(isExpanded ? null : pk.id);
                            setConfirmPassword("");
                            setErrorMessage(null);
                          }}
                          className="rounded border border-border bg-elevated px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-accent/60 hover:text-accent disabled:opacity-40"
                        >
                          {isExpanded
                            ? "Cancel"
                            : "Enable Biometric Vault Unlock"}
                        </button>
                      )
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <form
                    onSubmit={(e) => handleEnrollPrf(pk.id, e)}
                    className="flex flex-col gap-2.5 border-t border-border pt-3 sm:flex-row sm:items-end"
                  >
                    <div className="flex-1">
                      <label
                        htmlFor={`prf-pw-${pk.id}`}
                        className="block font-mono text-[11px] text-muted uppercase"
                      >
                        One-Time Account Password Confirmation
                      </label>
                      <input
                        id={`prf-pw-${pk.id}`}
                        type="password"
                        required
                        autoComplete="current-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirm password to wrap vault keys locally"
                        className="mt-1 w-full rounded border border-border bg-surface px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isBusy || confirmPassword.length === 0}
                      className="rounded bg-accent px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                    >
                      {isBusy ? "Tap Passkey..." : "Wrap Vault Key & Enroll"}
                    </button>
                  </form>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
