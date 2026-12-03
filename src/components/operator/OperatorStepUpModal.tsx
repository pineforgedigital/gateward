"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import {
  AlertBanner,
  Button,
  FingerprintIcon,
  Input,
  KeyIcon,
  Modal,
  useToast,
} from "@/components/ui";
import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto";
import { deriveSplitPasswordKeys } from "@/lib/crypto/account";

interface StepUpStatusResponse {
  ok?: boolean;
  verified?: boolean;
  expires_at?: string | null;
  kdf_salt?: string | null;
  has_password?: boolean;
  has_passkeys?: boolean;
  passkey_required?: boolean;
  passkey_challenge_id?: string | null;
  passkey_options?: Parameters<typeof startAuthentication>[0]["optionsJSON"] | null;
  error?: string;
}

export interface OperatorStepUpModalProps {
  isOpen: boolean;
  onClose: () => void;
  onVerified: (expiresAt: string | null) => void | Promise<void>;
  actionDescription?: string;
}

function StepUpModalBody({
  onClose,
  onVerified,
  busyMode,
  setBusyMode,
}: {
  onClose: () => void;
  onVerified: (expiresAt: string | null) => void | Promise<void>;
  busyMode: "password" | "passkey" | null;
  setBusyMode: (mode: "password" | "passkey" | null) => void;
}) {
  const toast = useToast();
  const [statusLoading, setStatusLoading] = useState(true);
  const [kdfSalt, setKdfSalt] = useState<string | null>(null);
  const [hasPassword, setHasPassword] = useState(false);
  const [hasPasskeys, setHasPasskeys] = useState(false);
  const [passkeyRequired, setPasskeyRequired] = useState(false);
  const [password, setPassword] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void fetch("/api/operator/step-up/status", { cache: "no-store" })
      .then(async (res) => {
        const data = (await res
          .json()
          .catch(() => null)) as StepUpStatusResponse | null;
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error ?? "Unable to load step-up status.");
        }
        if (cancelled) return;
        setKdfSalt(data.kdf_salt ?? null);
        setHasPassword(Boolean(data.has_password));
        setHasPasskeys(Boolean(data.has_passkeys));
        setPasskeyRequired(
          Boolean(data.passkey_required ?? data.has_passkeys),
        );
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Failed to initialize step-up confirmation.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function notifyVerified(expiresAt: string | null) {
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("gateward:operator-step-up", {
          detail: { expires_at: expiresAt },
        }),
      );
    }
  }

  async function handlePasswordVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!kdfSalt || !password) return;
    setBusyMode("password");
    setErrorMsg(null);

    let authVerifier: Uint8Array | null = null;
    try {
      const saltBytes = decodeBase64Url(kdfSalt);
      const keys = await deriveSplitPasswordKeys(password, saltBytes);
      authVerifier = keys.authVerifier;
      const encodedVerifier = encodeBase64Url(authVerifier);

      const res = await fetch("/api/operator/step-up/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "password",
          passwordVerifier: encodedVerifier,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        expires_at?: string;
        error?: string;
      } | null;

      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Step-up verification failed.");
      }

      setPassword("");
      notifyVerified(payload.expires_at ?? null);
      toast.success(
        "Operator session elevated",
        "High-impact controls unlocked for 10 minutes.",
      );
      await onVerified(payload.expires_at ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Password verification failed.",
      );
    } finally {
      authVerifier?.fill(0);
      setBusyMode(null);
    }
  }

  async function handlePasskeyVerify() {
    setBusyMode("passkey");
    setErrorMsg(null);
    try {
      const statusRes = await fetch("/api/operator/step-up/status?passkey=1", {
        cache: "no-store",
      });
      const statusData = (await statusRes
        .json()
        .catch(() => null)) as StepUpStatusResponse | null;

      if (
        !statusRes.ok ||
        !statusData?.ok ||
        !statusData.passkey_challenge_id ||
        !statusData.passkey_options
      ) {
        throw new Error(
          statusData?.error ?? "Passkey challenge unavailable.",
        );
      }

      const assertion = await startAuthentication({
        optionsJSON: statusData.passkey_options,
      });

      const verifyRes = await fetch("/api/operator/step-up/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "passkey",
          challenge_id: statusData.passkey_challenge_id,
          response: assertion,
        }),
      });
      const payload = (await verifyRes.json().catch(() => null)) as {
        ok?: boolean;
        expires_at?: string;
        error?: string;
      } | null;

      if (!verifyRes.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Passkey verification failed.");
      }

      notifyVerified(payload.expires_at ?? null);
      toast.success(
        "Operator session elevated",
        "High-impact controls unlocked for 10 minutes.",
      );
      await onVerified(payload.expires_at ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Passkey verification failed.",
      );
    } finally {
      setBusyMode(null);
    }
  }

  return (
    <div className="space-y-4">
      {errorMsg && (
        <AlertBanner variant="danger" title="Step-up verification failed">
          <p>{errorMsg}</p>
        </AlertBanner>
      )}

      {statusLoading ? (
        <p className="text-xs text-muted">Loading verification options...</p>
      ) : (
        <>
          {!passkeyRequired && hasPassword && kdfSalt && (
            <form onSubmit={handlePasswordVerify} className="space-y-3">
              <Input
                id="operator-step-up-password"
                type="password"
                required
                autoComplete="current-password"
                label="Operator account password"
                hint="Your browser derives the split-key verifier locally; your plaintext password is never transmitted."
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busyMode !== null}
              />
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busyMode !== null}
                  onClick={onClose}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  loading={busyMode === "password"}
                  disabled={busyMode !== null || password.length === 0}
                  leftIcon={
                    busyMode !== "password" ? (
                      <KeyIcon className="h-3.5 w-3.5" />
                    ) : undefined
                  }
                >
                  Verify Password &amp; Continue
                </Button>
              </div>
            </form>
          )}

          {hasPasskeys && (
            <div
              className={
                !passkeyRequired && hasPassword && kdfSalt
                  ? "space-y-2 border-t border-border pt-3"
                  : "space-y-3"
              }
            >
              <p className="text-xs text-muted">
                {passkeyRequired
                  ? "Passkey verification is required because this operator account has passkeys enrolled."
                  : "Or verify with an enrolled Passkey:"}
              </p>
              <div className="flex justify-end gap-2">
                {(passkeyRequired || !hasPassword || !kdfSalt) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyMode !== null}
                    onClick={onClose}
                  >
                    Cancel
                  </Button>
                )}
                <Button
                  type="button"
                  variant={passkeyRequired ? "primary" : "secondary"}
                  size="sm"
                  loading={busyMode === "passkey"}
                  disabled={busyMode !== null}
                  leftIcon={
                    busyMode !== "passkey" ? (
                      <FingerprintIcon className="h-3.5 w-3.5" />
                    ) : undefined
                  }
                  onClick={() => void handlePasskeyVerify()}
                >
                  Verify with Passkey
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function OperatorStepUpModal({
  isOpen,
  onClose,
  onVerified,
  actionDescription = "Confirm your operator identity to authorize high-impact admin actions for the next 10 minutes.",
}: OperatorStepUpModalProps) {
  const [busyMode, setBusyMode] = useState<"password" | "passkey" | null>(null);

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (busyMode === null) onClose();
      }}
      eyebrow="Zero-Knowledge Re-Authentication"
      title="Confirm operator identity"
      description={actionDescription}
      preventClose={busyMode !== null}
    >
      {isOpen ? (
        <StepUpModalBody
          onClose={onClose}
          onVerified={onVerified}
          busyMode={busyMode}
          setBusyMode={setBusyMode}
        />
      ) : null}
    </Modal>
  );
}
