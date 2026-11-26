"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  EmergencyKitModal,
  type EmergencyKitData,
} from "@/components/settings/EmergencyKitModal";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FingerprintIcon,
  Input,
  KeyIcon,
} from "@/components/ui";
import {
  formatRelativeLastActive,
  formatSessionDeviceLabel,
} from "@/lib/auth/session-display";
import {
  computeRecoveryProof,
  decodeBase64Url,
  encodeBase64Url,
  generateIdentityKeyPair,
  generateRecoveryKey,
  type LabeledBatchInput,
  type LabeledTransferInput,
  type PersonalMatterInput,
  preparePasswordChangeRotation,
  preparePasswordRotationFromUnlockedVault,
  type VersionedUserKeyInput,
  wrapPrivateKeyWithKek,
  wrapPrivateKeyWithRecoveryKey,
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
  hasPrfPasskeys = false,
  userEmail = "",
  keyFingerprint = "",
  recoveryKeyRotatedAt = null,
  highlightPasskeyReset = false,
}: {
  canChangePassword: boolean;
  section?: "all" | "rotation" | "sessions";
  hasPrfPasskeys?: boolean;
  userEmail?: string;
  keyFingerprint?: string;
  recoveryKeyRotatedAt?: string | null;
  highlightPasskeyReset?: boolean;
}) {
  const router = useRouter();
  const {
    userId,
    rotateVaultKeys,
    getKek,
    getPrivateKey,
    isUnlocked,
    canUnlockWithPasskeyPrf,
    keyVersions,
    activeKeyVersion,
    addRotatedIdentityKey,
    openUnlockModal,
    unlockWithPasskeyPrf,
  } = useVaultKey();

  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [sessionsFetchedAtMs, setSessionsFetchedAtMs] = useState<number>(0);
  const [loadingSessions, setLoadingSessions] = useState(
    section !== "rotation",
  );
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<string | null>(null);
  const [busySessionAction, setBusySessionAction] = useState<string | null>(
    null,
  );

  // Standard password rotation (requires current password)
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  // Tier 1: Passkey-assisted password reset (no current password needed)
  const [prfNewPassword, setPrfNewPassword] = useState("");
  const [prfConfirmPassword, setPrfConfirmPassword] = useState("");
  const [resettingViaPasskey, setResettingViaPasskey] = useState(false);
  const [prfResetError, setPrfResetError] = useState<string | null>(null);
  const [prfResetSuccess, setPrfResetSuccess] = useState<string | null>(null);

  // Tier 2: Emergency Kit / Recovery Key rotation
  const [rotatingRecoveryKey, setRotatingRecoveryKey] = useState(false);
  const [recoveryRotateError, setRecoveryRotateError] = useState<string | null>(
    null,
  );
  const [lastRotatedAt, setLastRotatedAt] = useState<string | null>(
    recoveryKeyRotatedAt,
  );
  const [emergencyKitModal, setEmergencyKitModal] =
    useState<EmergencyKitData | null>(null);

  // Identity key version rotation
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
    const data = (await res.json()) as {
      serverNowMs?: number;
      sessions: ActiveSessionItem[];
    };
    setSessions(data.sessions);
    if (typeof data.serverNowMs === "number") {
      setSessionsFetchedAtMs(data.serverNowMs);
    }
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
        const data = (await res.json()) as {
          serverNowMs?: number;
          sessions: ActiveSessionItem[];
        };
        if (!active) return;
        setSessions(data.sessions);
        if (typeof data.serverNowMs === "number") {
          setSessionsFetchedAtMs(data.serverNowMs);
        }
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
      setSessionStatus("Device signed out.");
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : "Failed to sign out device.",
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
        throw new Error("Failed to sign out other devices.");
      }
      const data = (await res.json()) as { revoked_count: number };
      await refreshSessions();
      setSessionStatus(
        `Signed out ${data.revoked_count} other active device(s).`,
      );
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : "Failed to sign out other devices.",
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
        personal_matters?: PersonalMatterInput[];
        labeled_batches?: LabeledBatchInput[];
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
        personalMatters: labelsData.personal_matters ?? [],
        labeledBatches: labelsData.labeled_batches ?? [],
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
          rewrapped_matters: rotated.rewrappedMatters,
          rewrapped_batches: rotated.rewrappedBatches,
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
        `Password updated cleanly (${changeJson?.rewrapped_label_count ?? 0} label(s) re-wrapped, ${changeJson?.revoked_other_sessions ?? 0} other session(s) signed out). Re-enable Passkey Vault Unlock if used.`,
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

  async function handlePasskeyAssistedReset(e: React.FormEvent) {
    e.preventDefault();
    setPrfResetError(null);
    setPrfResetSuccess(null);

    if (!userId) {
      setPrfResetError("Authenticated user context is unavailable.");
      return;
    }
    if (prfNewPassword.length < 12) {
      setPrfResetError("New password must be at least 12 characters long.");
      return;
    }
    if (prfNewPassword !== prfConfirmPassword) {
      setPrfResetError("New password and confirmation do not match.");
      return;
    }

    setResettingViaPasskey(true);
    try {
      if (!isUnlocked) {
        await unlockWithPasskeyPrf();
      }

      const kek = getKek();
      const priv = getPrivateKey(activeKeyVersion);
      if (!kek || !priv) {
        throw new Error(
          "Unlock your vault with a PRF-enrolled passkey first to verify key possession.",
        );
      }

      const initRes = await fetch("/api/auth/password/passkey-reset/init", {
        method: "POST",
      });
      const initData = (await initRes.json().catch(() => null)) as {
        error?: string;
        challenge_id?: string;
        server_ephemeral_public_key?: string;
        labeled_transfers?: LabeledTransferInput[];
        personal_matters?: PersonalMatterInput[];
        labeled_batches?: LabeledBatchInput[];
        user_keys?: VersionedUserKeyInput[];
      } | null;
      if (
        !initRes.ok ||
        !initData?.challenge_id ||
        !initData.server_ephemeral_public_key
      ) {
        throw new Error(
          initData?.error ??
            "Could not initialize Passkey-assisted password reset.",
        );
      }

      const proof = await computeRecoveryProof(
        priv,
        decodeBase64Url(initData.server_ephemeral_public_key),
        initData.challenge_id,
      );

      const rotated = await preparePasswordRotationFromUnlockedVault({
        userId,
        currentKek: kek,
        activePrivateKeyPkcs8: priv,
        newPassword: prfNewPassword,
        labeledTransfers: initData.labeled_transfers ?? [],
        personalMatters: initData.personal_matters ?? [],
        labeledBatches: initData.labeled_batches ?? [],
        userKeys: initData.user_keys ?? [],
      });

      const completeRes = await fetch(
        "/api/auth/password/passkey-reset/complete",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            challenge_id: initData.challenge_id,
            recovery_proof: encodeBase64Url(proof),
            new_kdf_salt: rotated.newKdfSaltB64u,
            new_auth_verifier: rotated.newAuthVerifierB64u,
            new_encrypted_private_key: rotated.newEncryptedPrivateKeyB64u,
            rewrapped_labels: rotated.rewrappedLabels,
            rewrapped_matters: rotated.rewrappedMatters,
            rewrapped_batches: rotated.rewrappedBatches,
            rewrapped_user_keys: rotated.rewrappedUserKeys,
          }),
        },
      );
      const completeJson = (await completeRes.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        rewrapped_label_count?: number;
        revoked_other_sessions?: number;
        cleared_prf_count?: number;
      } | null;

      if (!completeRes.ok || !completeJson?.ok) {
        rotated.privateKeyPkcs8.fill(0);
        for (const buf of rotated.privateKeysByVersion.values()) {
          buf.fill(0);
        }
        throw new Error(
          completeJson?.error ?? "Passkey-assisted password reset failed.",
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

      setPrfNewPassword("");
      setPrfConfirmPassword("");
      const clearedNote =
        (completeJson.cleared_prf_count ?? 0) > 0
          ? ` ${completeJson.cleared_prf_count} Passkey Vault Unlock wrapper(s) were cleared for your new password — re-enable Passkey Vault Unlock in the Passkeys & PRF tab.`
          : "";
      setPrfResetSuccess(
        `Password updated with zero data loss (${completeJson.rewrapped_label_count ?? 0} label(s) preserved, ${completeJson.revoked_other_sessions ?? 0} other session(s) signed out).${clearedNote}`,
      );
      router.refresh();
    } catch (err) {
      setPrfResetError(
        err instanceof Error
          ? err.message
          : "Passkey-assisted password reset failed.",
      );
    } finally {
      setResettingViaPasskey(false);
    }
  }

  async function handleRegenerateEmergencyKit() {
    setRecoveryRotateError(null);
    const priv = getPrivateKey(activeKeyVersion);
    if (!isUnlocked || !priv) {
      openUnlockModal();
      return;
    }

    setRotatingRecoveryKey(true);
    const recoveryKey = generateRecoveryKey();
    try {
      const initRes = await fetch("/api/auth/recovery-key/init", {
        method: "POST",
      });
      const initData = (await initRes.json().catch(() => null)) as {
        error?: string;
        challenge_id?: string;
        server_ephemeral_public_key?: string;
      } | null;
      if (
        !initRes.ok ||
        !initData?.challenge_id ||
        !initData.server_ephemeral_public_key
      ) {
        throw new Error(
          initData?.error ?? "Unable to start Emergency Kit rotation.",
        );
      }

      const [proof, wrappedRecovery] = await Promise.all([
        computeRecoveryProof(
          priv,
          decodeBase64Url(initData.server_ephemeral_public_key),
          initData.challenge_id,
        ),
        wrapPrivateKeyWithRecoveryKey(priv, recoveryKey.raw),
      ]);

      const rotateRes = await fetch("/api/auth/recovery-key/rotate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge_id: initData.challenge_id,
          recovery_proof: encodeBase64Url(proof),
          recovery_encrypted_private_key: encodeBase64Url(wrappedRecovery),
        }),
      });
      const rotateJson = (await rotateRes.json().catch(() => null)) as {
        ok?: boolean;
        rotated_at?: string;
        error?: string;
      } | null;

      if (!rotateRes.ok || !rotateJson?.ok) {
        throw new Error(
          rotateJson?.error ?? "Failed to rotate Recovery Key.",
        );
      }

      const rotatedAt = rotateJson.rotated_at ?? new Date().toISOString();
      setLastRotatedAt(rotatedAt);
      setEmergencyKitModal({
        email: userEmail || "Gateward account",
        keyVersion: activeKeyVersion,
        fingerprint: keyFingerprint || "Unavailable",
        recoveryKey: recoveryKey.formatted,
        generatedAtIso: rotatedAt,
      });
      router.refresh();
    } catch (err) {
      setRecoveryRotateError(
        err instanceof Error
          ? err.message
          : "Could not regenerate Emergency Kit.",
      );
    } finally {
      recoveryKey.raw.fill(0);
      setRotatingRecoveryKey(false);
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
              <p className="text-xs font-semibold text-accent">Devices</p>
              <CardTitle>Active sessions</CardTitle>
              <CardDescription>
                Signed-in browsers and CLI clients currently holding an active
                session cookie.
              </CardDescription>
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
                  ? "Signing out..."
                  : "Sign out all other devices"}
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
                {sessions.map((item) => {
                  const device = formatSessionDeviceLabel(item.userAgentFamily);
                  const relativeSeen = formatRelativeLastActive(
                    item.lastSeenAt,
                    sessionsFetchedAtMs,
                  );
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas px-4 py-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-fg">
                            {device.label}
                          </span>
                          {item.isCurrent && (
                            <Badge variant="accent" size="sm">
                              This device
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted">
                          {relativeSeen}
                          {item.ipHashPrefix ? (
                            <span className="font-mono">
                              {" "}
                              · IP {item.ipHashPrefix}
                            </span>
                          ) : null}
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
                          Sign out
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {showRotation && (
        <>
          <Card className={highlightPasskeyReset ? "border-accent/40" : ""}>
            <CardHeader>
              <p className="text-xs font-semibold text-accent">
                Tier 1 Recovery · Zero data loss
              </p>
              <CardTitle>Passkey-assisted password reset</CardTitle>
              <CardDescription>
                Forgot your current password? Unwrap your vault using a
                PRF-enrolled Passkey and set a new password while keeping every
                X25519 identity key and dashboard label intact.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              {!hasPrfPasskeys && !canUnlockWithPasskeyPrf ? (
                <AlertBanner variant="info">
                  Enroll Passkey Vault Unlock (PRF) in the{" "}
                  <strong>Passkeys &amp; PRF</strong> tab to enable zero-data
                  password reset without entering your old password.
                </AlertBanner>
              ) : (
                <form
                  onSubmit={(e) => void handlePasskeyAssistedReset(e)}
                  className="space-y-4"
                >
                  {prfResetError && (
                    <AlertBanner
                      variant="danger"
                      onDismiss={() => setPrfResetError(null)}
                    >
                      {prfResetError}
                    </AlertBanner>
                  )}
                  {prfResetSuccess && (
                    <AlertBanner
                      variant="success"
                      onDismiss={() => setPrfResetSuccess(null)}
                    >
                      {prfResetSuccess}
                    </AlertBanner>
                  )}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <Input
                      id="prf-new-password"
                      label="New password (12+ chars)"
                      type="password"
                      required
                      minLength={12}
                      autoComplete="new-password"
                      value={prfNewPassword}
                      onChange={(e) => setPrfNewPassword(e.target.value)}
                    />
                    <Input
                      id="prf-confirm-password"
                      label="Confirm new password"
                      type="password"
                      required
                      minLength={12}
                      autoComplete="new-password"
                      value={prfConfirmPassword}
                      onChange={(e) => setPrfConfirmPassword(e.target.value)}
                    />
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={resettingViaPasskey}
                    disabled={resettingViaPasskey}
                    leftIcon={<FingerprintIcon className="h-3.5 w-3.5" />}
                  >
                    {resettingViaPasskey
                      ? "Verifying Passkey & Updating..."
                      : isUnlocked
                        ? "Set new password using unlocked vault"
                        : "Verify Passkey & Set New Password"}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-accent">
                  Tier 2 Recovery · Offline backup
                </p>
                <CardTitle>Emergency Kit &amp; Recovery Key</CardTitle>
                <CardDescription>
                  Generate a fresh 256-bit Recovery Key and print or download an
                  offline Emergency Kit. Regenerating immediately invalidates
                  your previous Recovery Key.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={rotatingRecoveryKey}
                disabled={rotatingRecoveryKey}
                leftIcon={<KeyIcon className="h-3.5 w-3.5" />}
                onClick={() => void handleRegenerateEmergencyKit()}
              >
                {rotatingRecoveryKey
                  ? "Generating kit..."
                  : isUnlocked
                    ? "Regenerate & Print Emergency Kit"
                    : "Unlock vault to regenerate kit"}
              </Button>
            </CardHeader>

            <CardContent className="space-y-3">
              {recoveryRotateError && (
                <AlertBanner
                  variant="danger"
                  onDismiss={() => setRecoveryRotateError(null)}
                >
                  {recoveryRotateError}
                </AlertBanner>
              )}
              <p className="text-xs text-muted">
                {lastRotatedAt
                  ? `Last rotated on ${new Date(lastRotatedAt).toLocaleString()}.`
                  : "Using the Recovery Key created during initial account signup."}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <p className="text-xs font-semibold text-accent">Key Rotation</p>
              <CardTitle>Change account password</CardTitle>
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
                      label="Current password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                    />
                    <Input
                      label="New password (12+ chars)"
                      type="password"
                      required
                      minLength={12}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                    <Input
                      label="Confirm new password"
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
                      ? "Re-wrapping keys & rotating..."
                      : "Rotate password & re-wrap vault"}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-accent">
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
                  ? "Rotating X25519 key..."
                  : isUnlocked
                    ? "Rotate X25519 Identity Key"
                    : "Unlock vault to rotate key"}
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
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-canvas px-3 py-2 font-mono"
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

      <EmergencyKitModal
        kit={emergencyKitModal}
        onClose={() => setEmergencyKitModal(null)}
      />
    </div>
  );
}
