"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ChevronLeftIcon,
  FingerprintIcon,
  Input,
  KeyIcon,
  ShieldIcon,
} from "@/components/ui";
import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto";
import { deriveSplitPasswordKeys } from "@/lib/crypto/account";

interface UnlockStatusResponse {
  ok?: boolean;
  unlocked?: boolean;
  expires_at?: string | null;
  kdf_salt?: string | null;
  has_password?: boolean;
  has_passkeys?: boolean;
  passkey_required?: boolean;
  passkey_challenge_id?: string | null;
  passkey_options?: Parameters<typeof startAuthentication>[0]["optionsJSON"] | null;
  error?: string;
}

interface OperatorUnlockFormProps {
  userEmail: string;
  nextPath: string;
}

export function OperatorUnlockForm({
  userEmail,
  nextPath,
}: OperatorUnlockFormProps) {
  const router = useRouter();
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [kdfSalt, setKdfSalt] = useState<string | null>(null);
  const [hasPassword, setHasPassword] = useState(false);
  const [hasPasskeys, setHasPasskeys] = useState(false);
  const [passkeyRequired, setPasskeyRequired] = useState(false);
  const [password, setPassword] = useState("");
  const [busyMode, setBusyMode] = useState<"password" | "passkey" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/operator/unlock/status", { cache: "no-store" })
      .then(async (res) => {
        const data = (await res
          .json()
          .catch(() => null)) as UnlockStatusResponse | null;
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error ?? "Unable to load operator unlock state.");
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
              : "Failed to initialize unlock check.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingStatus(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function handlePasswordUnlock(e: React.FormEvent) {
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

      const res = await fetch("/api/operator/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "password",
          passwordVerifier: encodedVerifier,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Operator unlock failed.");
      }

      setPassword("");
      router.replace(nextPath);
      router.refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Password verification failed.",
      );
    } finally {
      authVerifier?.fill(0);
      setBusyMode(null);
    }
  }

  async function handlePasskeyUnlock() {
    setBusyMode("passkey");
    setErrorMsg(null);
    try {
      const statusRes = await fetch("/api/operator/unlock/status?passkey=1", {
        cache: "no-store",
      });
      const statusData = (await statusRes
        .json()
        .catch(() => null)) as UnlockStatusResponse | null;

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

      const verifyRes = await fetch("/api/operator/unlock", {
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
        error?: string;
      } | null;

      if (!verifyRes.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Passkey unlock failed.");
      }

      router.replace(nextPath);
      router.refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Passkey verification failed.",
      );
    } finally {
      setBusyMode(null);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-warm-canvas gw-hero-backdrop px-4 py-12 text-fg">
      <div className="gw-animate-in w-full max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/app"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-secondary hover:text-fg"
          >
            <ChevronLeftIcon className="h-3.5 w-3.5" />
            <span>Back to Workspace</span>
          </Link>
          <Badge variant="sage">Sentinel Gate</Badge>
        </div>

        <Card>
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <ShieldIcon className="h-5 w-5" />
            </div>
            <CardTitle>Unlock Gateward Sentinel</CardTitle>
            <CardDescription>
              Re-authenticate as <span className="font-medium text-fg">{userEmail}</span>{" "}
              to enter Gateward Sentinel&apos;s metadata-only platform controls for 30 minutes.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {errorMsg && (
              <AlertBanner variant="danger" title="Unlock failed">
                <p>{errorMsg}</p>
              </AlertBanner>
            )}

            {loadingStatus ? (
              <p className="text-xs text-muted">
                Loading verification methods...
              </p>
            ) : (
              <>
                {!passkeyRequired && hasPassword && kdfSalt && (
                  <form onSubmit={handlePasswordUnlock} className="space-y-3">
                    <Input
                      id="operator-unlock-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      label="Operator password"
                      hint="Your browser derives the split-key verifier locally; your plaintext password never leaves this device."
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={busyMode !== null}
                    />
                    <Button
                      type="submit"
                      className="w-full justify-center"
                      loading={busyMode === "password"}
                      disabled={busyMode !== null || password.length === 0}
                      leftIcon={
                        busyMode !== "password" ? (
                          <KeyIcon className="h-4 w-4" />
                        ) : undefined
                      }
                    >
                      Unlock Sentinel
                    </Button>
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
                        ? "Passkey verification is required for operator unlock when a passkey is enrolled on your account."
                        : "Or unlock using an enrolled Passkey:"}
                    </p>
                    <Button
                      type="button"
                      variant={passkeyRequired ? "primary" : "secondary"}
                      className="w-full justify-center"
                      loading={busyMode === "passkey"}
                      disabled={busyMode !== null}
                      leftIcon={
                        busyMode !== "passkey" ? (
                          <FingerprintIcon className="h-4 w-4" />
                        ) : undefined
                      }
                      onClick={() => void handlePasskeyUnlock()}
                    >
                      Unlock with Passkey
                    </Button>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
