"use client";

import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from "@simplewebauthn/browser";
import { useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  FingerprintIcon,
  Input,
} from "@/components/ui";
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
        error instanceof Error
          ? error.message
          : "Passkey registration cancelled.",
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
      setErrorMessage(
        "WebAuthn PRF requires a modern WebAuthn-capable browser.",
      );
      return;
    }

    setBusyPrfCredId(credentialId);
    setStatusMessage(null);
    setErrorMessage(null);

    let rawKek: Uint8Array<ArrayBuffer> | null = null;
    let privateKeyPkcs8: Uint8Array<ArrayBuffer> | null = null;
    let prfOutput: Uint8Array<ArrayBuffer> | null = null;

    try {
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
    <Card>
      <CardHeader>
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          WebAuthn Passkeys
        </p>
        <CardTitle>Hardware &amp; Device Passkeys</CardTitle>
        <CardDescription>
          Register a device passkey for passwordless sign-in, and optionally
          enroll WebAuthn PRF Biometric Vault Unlock to unwrap your X25519
          identity key and label KEK in one tap.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        <form
          onSubmit={(e) => void handleRegisterPasskey(e)}
          className="flex flex-col gap-3 sm:flex-row"
        >
          <Input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={80}
            disabled={isRegistering}
            placeholder="Device label (e.g., Workstation, YubiKey)"
            aria-label="Passkey device label"
            wrapperClassName="flex-1"
          />
          <Button
            type="submit"
            variant="primary"
            loading={isRegistering}
            disabled={isRegistering}
          >
            {isRegistering ? "Waiting for Passkey..." : "Register Passkey"}
          </Button>
        </form>

        {statusMessage && (
          <AlertBanner
            variant="success"
            onDismiss={() => setStatusMessage(null)}
          >
            {statusMessage}
          </AlertBanner>
        )}
        {errorMessage && (
          <AlertBanner
            variant="danger"
            onDismiss={() => setErrorMessage(null)}
          >
            {errorMessage}
          </AlertBanner>
        )}

        <div className="space-y-3">
          {passkeys.length === 0 ? (
            <EmptyState
              icon={<FingerprintIcon className="h-5 w-5" />}
              title="No passkeys registered yet"
              description="Add a hardware security key or platform passkey above for phishing-resistant authentication."
            />
          ) : (
            passkeys.map((pk) => {
              const isExpanded = enrollingCredId === pk.id;
              const isBusy = busyPrfCredId === pk.id;

              return (
                <div
                  key={pk.id}
                  className="space-y-3 rounded-md border border-border bg-canvas px-4 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-fg">
                          {pk.label || "Passkey"}
                        </p>
                        <Badge
                          variant={
                            pk.prfEnrolled
                              ? "accent"
                              : pk.prfSupported
                                ? "info"
                                : "neutral"
                          }
                          size="sm"
                        >
                          {pk.prfEnrolled
                            ? "PRF VAULT ACTIVE"
                            : pk.prfSupported
                              ? "PRF READY"
                              : "STANDARD"}
                        </Badge>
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
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleDisablePrf(pk.id)}
                        >
                          {isBusy ? "Disabling..." : "Disable Vault Unlock"}
                        </Button>
                      ) : (
                        accountKeys?.kdfSalt && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => {
                              setEnrollingCredId(isExpanded ? null : pk.id);
                              setConfirmPassword("");
                              setErrorMessage(null);
                            }}
                          >
                            {isExpanded
                              ? "Cancel"
                              : "Enable Biometric Vault Unlock"}
                          </Button>
                        )
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <form
                      onSubmit={(e) => void handleEnrollPrf(pk.id, e)}
                      className="flex flex-col gap-2.5 border-t border-border pt-3 sm:flex-row sm:items-end"
                    >
                      <Input
                        id={`prf-pw-${pk.id}`}
                        label="One-Time Account Password Confirmation"
                        type="password"
                        required
                        autoComplete="current-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirm password to wrap vault keys locally"
                        wrapperClassName="flex-1"
                        className="py-1.5 text-xs"
                      />
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        disabled={isBusy || confirmPassword.length === 0}
                      >
                        {isBusy ? "Tap Passkey..." : "Wrap Vault Key & Enroll"}
                      </Button>
                    </form>
                  )}
                </div>
              );
            })
          )}
        </div>
      </CardContent>
    </Card>
  );
}
