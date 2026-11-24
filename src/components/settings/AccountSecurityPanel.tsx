"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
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
}: {
  canChangePassword: boolean;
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
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<string | null>(null);
  const [busySessionAction, setBusySessionAction] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const [rotatingKey, setRotatingKey] = useState(false);
  const [keyRotateError, setKeyRotateError] = useState<string | null>(null);
  const [keyRotateSuccess, setKeyRotateSuccess] = useState<string | null>(null);

  async function refreshSessions() {
    const res = await fetch("/api/auth/sessions", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("Could not load active sessions.");
    }
    const data = (await res.json()) as { sessions: ActiveSessionItem[] };
    setSessions(data.sessions);
  }

  useEffect(() => {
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
  }, []);

  async function handleRevokeSession(sessionId: string) {
    setBusySessionAction(sessionId);
    setSessionError(null);
    setSessionStatus(null);
    try {
      const res = await fetch(`/api/auth/sessions/${sessionId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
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
        throw new Error(changeJson?.error ?? "Failed to update account password.");
      }

      const rewrappedByVersion = new Map(
        rotated.rewrappedUserKeys.map((k) => [k.version, k.encrypted_private_key]),
      );
      const nextKeyVersions = keyVersions.map((item) => ({
        ...item,
        encryptedPrivateKey:
          rewrappedByVersion.get(item.version) ?? item.encryptedPrivateKey,
      }));

      // Immediately sync in-RAM KEK & versioned X25519 keys so subsequent edits/decrypts use the new KEK.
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
      await refreshSessions();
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
        throw new Error(data?.error ?? "Failed to rotate X25519 identity key.");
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
      {/* Active Sessions */}
      <section className="space-y-4 rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Session Lifecycle
            </p>
            <h2 className="mt-1 text-lg font-semibold text-zinc-50">
              Active Sessions
            </h2>
          </div>
          {sessions.length > 1 && (
            <button
              type="button"
              disabled={busySessionAction !== null}
              onClick={() => void handleRevokeOtherSessions()}
              className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 font-mono text-xs text-danger hover:bg-danger/20 disabled:opacity-40"
            >
              {busySessionAction === "revoke-others"
                ? "Revoking..."
                : "Sign Out All Other Sessions"}
            </button>
          )}
        </div>

        {sessionError && (
          <p className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
            {sessionError}
          </p>
        )}
        {sessionStatus && (
          <p className="rounded border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-accent">
            {sessionStatus}
          </p>
        )}

        {loadingSessions ? (
          <p className="text-xs text-muted">Loading active sessions...</p>
        ) : (
          <ul className="space-y-2">
            {sessions.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-elevated px-4 py-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-zinc-100">
                      {item.userAgentFamily}
                    </span>
                    {item.isCurrent && (
                      <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] text-accent uppercase">
                        Current
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[11px] text-muted">
                    IP {item.ipHashPrefix ?? "unknown"} · Last seen{" "}
                    {new Date(item.lastSeenAt).toLocaleString()}
                  </p>
                </div>
                {!item.isCurrent && (
                  <button
                    type="button"
                    disabled={busySessionAction !== null}
                    onClick={() => void handleRevokeSession(item.id)}
                    className="rounded border border-danger/40 px-3 py-1 font-mono text-xs text-danger hover:bg-danger/15 disabled:opacity-40"
                  >
                    Revoke
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Zero-Knowledge Change Password */}
      <section className="space-y-4 rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div>
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Key Rotation
          </p>
          <h2 className="mt-1 text-lg font-semibold text-zinc-50">
            Change Account Password
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Re-wraps your X25519 identity key and all encrypted dashboard labels
            locally in browser RAM before committing atomically to Postgres.
          </p>
        </div>

        {!canChangePassword ? (
          <p className="rounded border border-border bg-canvas px-4 py-3 text-xs text-muted">
            Password rotation is unavailable because this account uses Passkey-only
            enrollment without a password verifier.
          </p>
        ) : (
          <form onSubmit={handleChangePassword} className="space-y-4">
            {passwordError && (
              <p className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                {passwordError}
              </p>
            )}
            {passwordSuccess && (
              <p className="rounded border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-accent">
                {passwordSuccess}
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="space-y-1 text-xs text-zinc-300">
                <span>Current Password</span>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-sm text-zinc-100"
                />
              </label>
              <label className="space-y-1 text-xs text-zinc-300">
                <span>New Password (12+ chars)</span>
                <input
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-sm text-zinc-100"
                />
              </label>
              <label className="space-y-1 text-xs text-zinc-300">
                <span>Confirm New Password</span>
                <input
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-sm text-zinc-100"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={changingPassword}
              className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {changingPassword
                ? "Re-wrapping Keys & Rotating..."
                : "Rotate Password & Re-wrap Vault"}
            </button>
          </form>
        )}
      </section>

      {/* Versioned X25519 Identity Key Rotation */}
      <section className="space-y-4 rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Forward Secrecy
            </p>
            <h2 className="mt-1 text-lg font-semibold text-zinc-50">
              X25519 Identity Key Version (v{activeKeyVersion})
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Rotate your asymmetric dropbox &amp; contact public key while keeping
              historical versions decrypt-only so older inbound deliveries stay readable.
            </p>
          </div>
          <button
            type="button"
            disabled={rotatingKey}
            onClick={() => void handleRotateIdentityKey()}
            className="rounded border border-accent/40 bg-accent/15 px-3.5 py-2 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-50"
          >
            {rotatingKey
              ? "Rotating X25519 Key..."
              : isUnlocked
                ? "Rotate X25519 Identity Key"
                : "Unlock Vault to Rotate Key"}
          </button>
        </div>

        {keyRotateError && (
          <p className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
            {keyRotateError}
          </p>
        )}
        {keyRotateSuccess && (
          <p className="rounded border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-accent">
            {keyRotateSuccess}
          </p>
        )}

        {keyVersions.length > 0 && (
          <ul className="space-y-1.5 text-xs">
            {keyVersions.map((kv) => (
              <li
                key={kv.version}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-elevated px-3 py-2 font-mono"
              >
                <span className="text-zinc-200">
                  v{kv.version} · {kv.publicKey.slice(0, 14)}...
                </span>
                <span
                  className={`rounded border px-2 py-0.5 text-[10px] uppercase ${
                    kv.status === "active"
                      ? "border-accent/40 bg-accent/10 text-accent"
                      : "border-border bg-canvas text-muted"
                  }`}
                >
                  {kv.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
