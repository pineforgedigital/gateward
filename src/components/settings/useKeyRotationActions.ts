"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import type { EmergencyKitData } from "@/components/settings/EmergencyKitModal";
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

interface UseKeyRotationActionsParams {
  showSessions: boolean;
  onSessionsChanged: () => Promise<void>;
  userEmail: string;
  keyFingerprint: string;
  recoveryKeyRotatedAt: string | null;
}

export function useKeyRotationActions({
  showSessions,
  onSessionsChanged,
  userEmail,
  keyFingerprint,
  recoveryKeyRotatedAt,
}: UseKeyRotationActionsParams) {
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

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const [prfNewPassword, setPrfNewPassword] = useState("");
  const [prfConfirmPassword, setPrfConfirmPassword] = useState("");
  const [resettingViaPasskey, setResettingViaPasskey] = useState(false);
  const [prfResetError, setPrfResetError] = useState<string | null>(null);
  const [prfResetSuccess, setPrfResetSuccess] = useState<string | null>(null);

  const [rotatingRecoveryKey, setRotatingRecoveryKey] = useState(false);
  const [recoveryRotateError, setRecoveryRotateError] = useState<string | null>(
    null,
  );
  const [lastRotatedAt, setLastRotatedAt] = useState<string | null>(
    recoveryKeyRotatedAt,
  );
  const [emergencyKitModal, setEmergencyKitModal] =
    useState<EmergencyKitData | null>(null);

  const [rotatingKey, setRotatingKey] = useState(false);
  const [keyRotateError, setKeyRotateError] = useState<string | null>(null);
  const [keyRotateSuccess, setKeyRotateSuccess] = useState<string | null>(null);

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
        await onSessionsChanged();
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

  return {
    isUnlocked,
    canUnlockWithPasskeyPrf,
    keyVersions,
    activeKeyVersion,
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    changingPassword,
    passwordError,
    setPasswordError,
    passwordSuccess,
    setPasswordSuccess,
    prfNewPassword,
    setPrfNewPassword,
    prfConfirmPassword,
    setPrfConfirmPassword,
    resettingViaPasskey,
    prfResetError,
    setPrfResetError,
    prfResetSuccess,
    setPrfResetSuccess,
    rotatingRecoveryKey,
    recoveryRotateError,
    setRecoveryRotateError,
    lastRotatedAt,
    emergencyKitModal,
    setEmergencyKitModal,
    rotatingKey,
    keyRotateError,
    setKeyRotateError,
    keyRotateSuccess,
    setKeyRotateSuccess,
    handleChangePassword,
    handlePasskeyAssistedReset,
    handleRegenerateEmergencyKit,
    handleRotateIdentityKey,
  };
}
