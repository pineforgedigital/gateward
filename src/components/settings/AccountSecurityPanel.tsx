"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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
  Input,
} from "@/components/ui";
import {
  encodeBase64Url,
  generateIdentityKeyPair,
  type LabeledTransferInput,
  preparePasswordChangeRotation,
  type VersionedUserKeyInput,
  wrapPrivateKeyWithKek,
} from "@/lib/crypto";

interface ActiveSessionItem {
  id: string;
  userAgentFamily: string;
  ipHashPrefix: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export function AccountSecurityPanel({
  canChangePassword,
  section = "all",
}: {
  canChangePassword: boolean;
  section?: "all" | "rotation" | "sessions";
}) {
  const router = useRouter();
  const {
    userId,
    rotateVaultKeys,
    getKek,
    isUnlocked,
    keyVersions,
    activeKeyVersion,
    addRotatedIdentityKey,
    openUnlockModal,
  } = useVaultKey();

  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(
    section !== "rotation",
  );
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<string | null>(null);
  const [busySessionAction, setBusySessionAction] = useState<string | null>(
    null,
  );

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const [rotatingKey, setRotatingKey] = useState(false);
  const [keyRotateError, setKeyRotateError] = useState<string | null>(null);
  const [keyRotateSuccess, setKeyRotateSuccess] = useState<string | null>(null);

  const showSessions = section === "all" || section === "sessions";
  const showRotation = section === "all" || section === "rotation";

  async function refreshSessions() {
    const res = await fetch("/api/auth/sessions", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("Could not load active sessions.");
    }
    const data = (await res.json()) as { sessions: ActiveSessionItem[] };
    setSessions(data.sessions);
  }

  useEffect(() => {
    if (!showSessions) return;
    let active = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/sessions", { cache: "no-store" });
        if (!res.ok) {
          throw new Error("Could not load active sessions.");
        }
        const data = (await res.json()) as { sessions: ActiveSessionItem[] };
        if (!active) return;
        setSessions(data.sessions);
        setSessionError(null);
      } catch (err) {
        if (!active) return;
        setSessionError(
          err instanceof Error ? err.message : "Failed to load sessions.",
        );
      } finally {
        if (active) setLoadingSessions(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [showSessions]);

  async function handleRevokeSession(sessionId: string) {
    setBusySessionAction(sessionId);
    setSessionError(null);
    setSessionStatus(null);
    try {
      const res = await fetch(`/api/auth/sessions/${sessionId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to revoke session.");
      }
      await refreshSessions();
      setSessionStatus("Session revoked.");
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : "Failed to revoke session.",
      );
    } finally {
      setBusySessionAction(null);
    }
  }

  async function handleRevokeOtherSessions() {
    setBusySessionAction("revoke-others");
    setSessionError(null);
    setSessionStatus(null);
    try {
      const res = await fetch("/api/auth/sessions/revoke-others", {
        method: "POST",
      });
      if (!res.ok) {
        throw new Error("Failed to revoke other sessions.");
      }
      const data = (await res.json()) as { revoked_count: number };
      await refreshSessions();
      setSessionStatus(
        `Revoked ${data.revoked_count} other active session(s).`,
      );
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : "Failed to revoke sessions.",
      );
    } finally {
      setBusySessionAction(null);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (!userId) {
      setPasswordError("Authenticated user context is unavailable.");
      return;
    }
    if (newPassword.length < 12) {
      setPasswordError("New password must be at least 12 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("New password and confirmation do not match.");
      return;
    }

    setChangingPassword(true);
    try {
      const labelsRes = await fetch("/api/auth/password/labels", {
        cache: "no-store",
      });
      if (!labelsRes.ok) {
        throw new Error("Could not fetch encrypted vault slots.");
      }
      const labelsData = (await labelsRes.json()) as {
        kdf_salt: string | null;
        encrypted_private_key: string;
        labeled_transfers: LabeledTransferInput[];
        user_keys?: VersionedUserKeyInput[];
      };
      if (!labelsData.kdf_salt) {
        throw new Error("Password slot is unavailable on this account.");
      }

      const rotated = await preparePasswordChangeRotation({
        userId,
        currentPassword,
        newPassword,
        currentKdfSaltB64: labelsData.kdf_salt,
        currentEncryptedPrivateKeyB64: labelsData.encrypted_private_key,
        labeledTransfers: labelsData.labeled_transfers,
        userKeys: labelsData.user_keys ?? [],
      });

      const changeRes = await fetch("/api/auth/password/change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_auth_verifier: rotated.currentAuthVerifierB64u,
          new_kdf_salt: rotated.newKdfSaltB64u,
          new_auth_verifier: rotated.newAuthVerifierB64u,
          new_encrypted_private_key: rotated.newEncryptedPrivateKeyB64u,
          rewrapped_labels: rotated.rewrappedLabels,
          rewrapped_user_keys: rotated.rewrappedUserKeys,
        }),
      });
      const changeJson = (await changeRes.json().catch(() => null)) as {
        error?: string;
        rewrapped_label_count?: number;
        revoked_other_sessions?: number;
      } | null;

      if (!changeRes.ok) {
        rotated.privateKeyPkcs8.fill(0);
        for (const buf of rotated.privateKeysByVersion.values()) {
          buf.fill(0);
        }
        throw new Error(
          changeJson?.error ?? "Failed to update account password.",
        );
      }

      const rewrappedByVersion = new Map(
        rotated.rewrappedUserKeys.map((k) => [
          k.version,
          k.encrypted_private_key,
        ]),
      );
      const nextKeyVersions = keyVersions.map((item) => ({
        ...item,
        encryptedPrivateKey:
          rewrappedByVersion.get(item.version) ?? item.encryptedPrivateKey,
      }));

      rotateVaultKeys({
        kek: rotated.newKek,
        privateKeyPkcs8: rotated.privateKeyPkcs8,
        privateKeysByVersion: rotated.privateKeysByVersion,
        nextKeyVersions,
        nextAccountKeys: {
          kdfSalt: rotated.newKdfSaltB64u,
          encryptedPrivateKey: rotated.newEncryptedPrivateKeyB64u,
        },
      });

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSuccess(
        `Password rotated cleanly (${changeJson?.rewrapped_label_count ?? 0} label(s) re-wrapped, ${changeJson?.revoked_other_sessions ?? 0} other session(s) signed out). Re-enroll Passkey Vault Unlock if used.`,
      );
      if (showSessions) {
        await refreshSessions();
      }
      router.refresh();
    } catch (err) {
      setPasswordError(
        err instanceof Error ? err.message : "Password change failed.",
      );
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleRotateIdentityKey() {
    setKeyRotateError(null);
    setKeyRotateSuccess(null);

    const kek = getKek();
    if (!isUnlocked || !kek) {
      openUnlockModal();
      return;
    }

    setRotatingKey(true);
    let newPriv: Uint8Array<ArrayBuffer> | null = null;
    try {
      const kp = await generateIdentityKeyPair();
      newPriv = kp.privateKeyPkcs8;
      const wrappedPriv = await wrapPrivateKeyWithKek(kp.privateKeyPkcs8, kek);
      const publicKeyB64 = encodeBase64Url(kp.publicKey);
      const encryptedPrivateKeyB64 = encodeBase64Url(wrappedPriv);

      const res = await fetch("/api/auth/keys/rotate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          public_key: publicKeyB64,
          encrypted_private_key: encryptedPrivateKeyB64,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        version?: number;
        previous_version?: number;
        created_at?: string;
      } | null;

      if (!res.ok || typeof data?.version !== "number") {
        throw new Error(
          data?.error ?? "Failed to rotate X25519 identity key.",
        );
      }

      addRotatedIdentityKey({
        version: data.version,
        publicKey: publicKeyB64,
        encryptedPrivateKey: encryptedPrivateKeyB64,
        privateKeyPkcs8: kp.privateKeyPkcs8,
        createdAt: data.created_at,
      });
      newPriv = null;
      setKeyRotateSuccess(
        `Rotated active identity key to v${data.version}. Previous v${data.previous_version ?? 1} remains in decrypt-only history.`,
      );
      router.refresh();
    } catch (err) {
      if (newPriv) {
        newPriv.fill(0);
      }
      setKeyRotateError(
        err instanceof Error ? err.message : "Identity key rotation failed.",
      );
    } finally {
      setRotatingKey(false);
    }
  }

  return (
    <div className="space-y-6">
      {showSessions && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs tracking-widest text-accent uppercase">
                Session Lifecycle
              </p>
              <CardTitle>Active Sessions</CardTitle>
            </div>
            {sessions.length > 1 && (
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busySessionAction !== null}
                onClick={() => void handleRevokeOtherSessions()}
              >
                {busySessionAction === "revoke-others"
                  ? "Revoking..."
                  : "Sign Out All Other Sessions"}
              </Button>
            )}
          </CardHeader>

          <CardContent className="space-y-4">
            {sessionError && (
              <AlertBanner
                variant="danger"
                onDismiss={() => setSessionError(null)}
              >
                {sessionError}
              </AlertBanner>
            )}
            {sessionStatus && (
              <AlertBanner
                variant="success"
                onDismiss={() => setSessionStatus(null)}
              >
                {sessionStatus}
              </AlertBanner>
            )}

            {loadingSessions ? (
              <p className="text-xs text-muted">Loading active sessions...</p>
            ) : (
              <ul className="space-y-2">
                {sessions.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-canvas px-4 py-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-fg">
                          {item.userAgentFamily}
                        </span>
                        {item.isCurrent && (
                          <Badge variant="accent" size="sm">
                            Current
                          </Badge>
                        )}
                      </div>
                      <p className="font-mono text-[11px] text-muted">
                        IP {item.ipHashPrefix ?? "unknown"} · Last seen{" "}
                        {new Date(item.lastSeenAt).toLocaleString()}
                      </p>
                    </div>
                    {!item.isCurrent && (
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        disabled={busySessionAction !== null}
                        onClick={() => void handleRevokeSession(item.id)}
                      >
                        Revoke
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {showRotation && (
        <>
          <Card>
            <CardHeader>
              <p className="font-mono text-xs tracking-widest text-accent uppercase">
                Key Rotation
              </p>
              <CardTitle>Change Account Password</CardTitle>
              <CardDescription>
                Re-wraps your X25519 identity key and all encrypted dashboard
                labels locally in browser RAM before committing atomically to
                Postgres.
              </CardDescription>
            </CardHeader>

            <CardContent>
              {!canChangePassword ? (
                <AlertBanner variant="info">
                  Password rotation is unavailable because this account uses
                  Passkey-only enrollment without a password verifier.
                </AlertBanner>
              ) : (
                <form
                  onSubmit={(e) => void handleChangePassword(e)}
                  className="space-y-4"
                >
                  {passwordError && (
                    <AlertBanner
                      variant="danger"
                      onDismiss={() => setPasswordError(null)}
                    >
                      {passwordError}
                    </AlertBanner>
                  )}
                  {passwordSuccess && (
                    <AlertBanner
                      variant="success"
                      onDismiss={() => setPasswordSuccess(null)}
                    >
                      {passwordSuccess}
                    </AlertBanner>
                  )}

                  <div className="grid gap-4 sm:grid-cols-3">
                    <Input
                      label="Current Password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                    />
                    <Input
                      label="New Password (12+ chars)"
                      type="password"
                      required
                      minLength={12}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                    <Input
                      label="Confirm New Password"
                      type="password"
                      required
                      minLength={12}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={changingPassword}
                    disabled={changingPassword}
                  >
                    {changingPassword
                      ? "Re-wrapping Keys & Rotating..."
                      : "Rotate Password & Re-wrap Vault"}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-xs tracking-widest text-accent uppercase">
                  Forward Secrecy
                </p>
                <CardTitle>
                  X25519 Identity Key Version (v{activeKeyVersion})
                </CardTitle>
                <CardDescription>
                  Rotate your asymmetric dropbox &amp; contact public key while
                  keeping historical versions decrypt-only so older inbound
                  deliveries stay readable.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={rotatingKey}
                disabled={rotatingKey}
                onClick={() => void handleRotateIdentityKey()}
              >
                {rotatingKey
                  ? "Rotating X25519 Key..."
                  : isUnlocked
                    ? "Rotate X25519 Identity Key"
                    : "Unlock Vault to Rotate Key"}
              </Button>
            </CardHeader>

            <CardContent className="space-y-4">
              {keyRotateError && (
                <AlertBanner
                  variant="danger"
                  onDismiss={() => setKeyRotateError(null)}
                >
                  {keyRotateError}
                </AlertBanner>
              )}
              {keyRotateSuccess && (
                <AlertBanner
                  variant="success"
                  onDismiss={() => setKeyRotateSuccess(null)}
                >
                  {keyRotateSuccess}
                </AlertBanner>
              )}

              {keyVersions.length > 0 && (
                <ul className="space-y-1.5 text-xs">
                  {keyVersions.map((kv) => (
                    <li
                      key={kv.version}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-canvas px-3 py-2 font-mono"
                    >
                      <span className="text-fg-secondary">
                        v{kv.version} · {kv.publicKey.slice(0, 14)}...
                      </span>
                      <Badge
                        variant={kv.status === "active" ? "accent" : "neutral"}
                        size="sm"
                      >
                        {kv.status}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
