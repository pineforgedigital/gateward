"use client";

import { ActiveSessionsCard } from "@/components/settings/ActiveSessionsCard";
import { EmergencyKitModal } from "@/components/settings/EmergencyKitModal";
import { IdentityKeyVersionCard } from "@/components/settings/IdentityKeyVersionCard";
import { PasswordRecoveryCards } from "@/components/settings/PasswordRecoveryCards";
import { useActiveSessions } from "@/components/settings/useActiveSessions";
import { useKeyRotationActions } from "@/components/settings/useKeyRotationActions";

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
  const showSessions = section === "all" || section === "sessions";
  const showRotation = section === "all" || section === "rotation";

  const activeSessions = useActiveSessions(showSessions);
  const rotation = useKeyRotationActions({
    showSessions,
    onSessionsChanged: activeSessions.refreshSessions,
    userEmail,
    keyFingerprint,
    recoveryKeyRotatedAt,
  });

  return (
    <div className="space-y-6">
      {showSessions && (
        <ActiveSessionsCard
          sessions={activeSessions.sessions}
          sessionsFetchedAtMs={activeSessions.sessionsFetchedAtMs}
          loadingSessions={activeSessions.loadingSessions}
          sessionError={activeSessions.sessionError}
          onDismissError={() => activeSessions.setSessionError(null)}
          sessionStatus={activeSessions.sessionStatus}
          onDismissStatus={() => activeSessions.setSessionStatus(null)}
          busySessionAction={activeSessions.busySessionAction}
          onRevokeSession={(id) => void activeSessions.handleRevokeSession(id)}
          onRevokeOtherSessions={() =>
            void activeSessions.handleRevokeOtherSessions()
          }
        />
      )}

      {showRotation && (
        <>
          <PasswordRecoveryCards
            highlightPasskeyReset={highlightPasskeyReset}
            hasPrfPasskeys={hasPrfPasskeys}
            canUnlockWithPasskeyPrf={rotation.canUnlockWithPasskeyPrf}
            isUnlocked={rotation.isUnlocked}
            prfNewPassword={rotation.prfNewPassword}
            onPrfNewPasswordChange={rotation.setPrfNewPassword}
            prfConfirmPassword={rotation.prfConfirmPassword}
            onPrfConfirmPasswordChange={rotation.setPrfConfirmPassword}
            resettingViaPasskey={rotation.resettingViaPasskey}
            prfResetError={rotation.prfResetError}
            onDismissPrfError={() => rotation.setPrfResetError(null)}
            prfResetSuccess={rotation.prfResetSuccess}
            onDismissPrfSuccess={() => rotation.setPrfResetSuccess(null)}
            onSubmitPasskeyReset={(e) =>
              void rotation.handlePasskeyAssistedReset(e)
            }
            rotatingRecoveryKey={rotation.rotatingRecoveryKey}
            recoveryRotateError={rotation.recoveryRotateError}
            onDismissRecoveryError={() =>
              rotation.setRecoveryRotateError(null)
            }
            lastRotatedAt={rotation.lastRotatedAt}
            onRegenerateEmergencyKit={() =>
              void rotation.handleRegenerateEmergencyKit()
            }
            canChangePassword={canChangePassword}
            currentPassword={rotation.currentPassword}
            onCurrentPasswordChange={rotation.setCurrentPassword}
            newPassword={rotation.newPassword}
            onNewPasswordChange={rotation.setNewPassword}
            confirmPassword={rotation.confirmPassword}
            onConfirmPasswordChange={rotation.setConfirmPassword}
            changingPassword={rotation.changingPassword}
            passwordError={rotation.passwordError}
            onDismissPasswordError={() => rotation.setPasswordError(null)}
            passwordSuccess={rotation.passwordSuccess}
            onDismissPasswordSuccess={() => rotation.setPasswordSuccess(null)}
            onSubmitChangePassword={(e) =>
              void rotation.handleChangePassword(e)
            }
          />

          <IdentityKeyVersionCard
            activeKeyVersion={rotation.activeKeyVersion}
            keyVersions={rotation.keyVersions}
            isUnlocked={rotation.isUnlocked}
            rotatingKey={rotation.rotatingKey}
            keyRotateError={rotation.keyRotateError}
            onDismissError={() => rotation.setKeyRotateError(null)}
            keyRotateSuccess={rotation.keyRotateSuccess}
            onDismissSuccess={() => rotation.setKeyRotateSuccess(null)}
            onRotateIdentityKey={() => void rotation.handleRotateIdentityKey()}
          />
        </>
      )}

      <EmergencyKitModal
        kit={rotation.emergencyKitModal}
        onClose={() => rotation.setEmergencyKitModal(null)}
      />
    </div>
  );
}
