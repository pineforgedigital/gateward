"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  useVaultKey,
  type VaultAutoLockMinutes,
} from "@/components/app/VaultKeyProvider";
import {
  AlertBanner,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  MailIcon,
  Modal,
  Select,
  Switch,
} from "@/components/ui";

export interface AccountPreferencesState {
  readonly vaultAutoLockMinutes: VaultAutoLockMinutes;
  readonly notifyOnTransferViewed: boolean;
  readonly notifyOnTransferBurned: boolean;
  readonly notifyOnDropboxSubmission: boolean;
  readonly notifyOnAttestationCompleted: boolean;
  readonly notifyOnRoomItem: boolean;
  readonly notifyOnExpirySummary: boolean;
  readonly emergencyKitSavedAt: string | null;
  readonly recoveryKeyRotatedAt: string | null;
}

export interface SoleOwnedOrgSummary {
  readonly id: string;
  readonly name: string;
}

interface AccountPreferencesPanelProps {
  currentEmail: string;
  initialPreferences: AccountPreferencesState;
  soleOwnedOrgs: readonly SoleOwnedOrgSummary[];
}

export function AccountPreferencesPanel({
  currentEmail,
  initialPreferences,
  soleOwnedOrgs,
}: AccountPreferencesPanelProps) {
  const router = useRouter();
  const { setAutoLockMinutes, lockKeys } = useVaultKey();

  // Email change state
  const [newEmail, setNewEmail] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSuccess, setEmailSuccess] = useState<string | null>(null);

  // Preferences state
  const [prefs, setPrefs] = useState<AccountPreferencesState>(initialPreferences);
  const [savingPref, setSavingPref] = useState(false);
  const [prefError, setPrefError] = useState<string | null>(null);
  const [prefStatus, setPrefStatus] = useState<string | null>(null);

  // Account deletion state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [confirmDeleteEmail, setConfirmDeleteEmail] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleRequestEmailChange(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEmailError(null);
    setEmailSuccess(null);
    setEmailBusy(true);
    try {
      const res = await fetch("/api/account/email-change/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ new_email: newEmail.trim().toLowerCase() }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        pending_email?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        throw new Error(
          data?.error ?? "Unable to send email verification link.",
        );
      }
      setEmailSuccess(
        `Verification link sent to ${data.pending_email}. Open the link within 30 minutes to complete changing your email.`,
      );
      setNewEmail("");
    } catch (err) {
      setEmailError(
        err instanceof Error ? err.message : "Email change request failed.",
      );
    } finally {
      setEmailBusy(false);
    }
  }

  async function patchPreferences(
    patch: {
      vault_auto_lock_minutes?: VaultAutoLockMinutes;
      notify_on_transfer_viewed?: boolean;
      notify_on_transfer_burned?: boolean;
      notify_on_dropbox_submission?: boolean;
      notify_on_attestation_completed?: boolean;
      notify_on_room_item?: boolean;
      notify_on_expiry_summary?: boolean;
    },
    successLabel: string,
  ) {
    setPrefError(null);
    setPrefStatus(null);
    setSavingPref(true);
    try {
      const res = await fetch("/api/account/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        preferences?: {
          vault_auto_lock_minutes: VaultAutoLockMinutes;
          notify_on_transfer_viewed: boolean;
          notify_on_transfer_burned: boolean;
          notify_on_dropbox_submission: boolean;
          notify_on_attestation_completed: boolean;
          notify_on_room_item: boolean;
          notify_on_expiry_summary: boolean;
          emergency_kit_saved_at: string | null;
          recovery_key_rotated_at: string | null;
        };
      } | null;
      if (!res.ok || !data?.ok || !data.preferences) {
        throw new Error(data?.error ?? "Unable to save preferences.");
      }
      const next: AccountPreferencesState = {
        vaultAutoLockMinutes: data.preferences.vault_auto_lock_minutes,
        notifyOnTransferViewed: data.preferences.notify_on_transfer_viewed,
        notifyOnTransferBurned: data.preferences.notify_on_transfer_burned,
        notifyOnDropboxSubmission:
          data.preferences.notify_on_dropbox_submission,
        notifyOnAttestationCompleted:
          data.preferences.notify_on_attestation_completed,
        notifyOnRoomItem: data.preferences.notify_on_room_item,
        notifyOnExpirySummary: data.preferences.notify_on_expiry_summary,
        emergencyKitSavedAt: data.preferences.emergency_kit_saved_at,
        recoveryKeyRotatedAt: data.preferences.recovery_key_rotated_at,
      };
      setPrefs(next);
      setAutoLockMinutes(next.vaultAutoLockMinutes);
      setPrefStatus(successLabel);
    } catch (err) {
      setPrefError(
        err instanceof Error ? err.message : "Failed to save preference.",
      );
    } finally {
      setSavingPref(false);
    }
  }

  async function handleDeleteAccount(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setDeleteError(null);
    setDeletingAccount(true);
    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirm_email: confirmDeleteEmail.trim().toLowerCase(),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error ?? "Unable to delete account.");
      }
      lockKeys();
      router.push("/");
      router.refresh();
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Account deletion failed.",
      );
      setDeletingAccount(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <p className="text-xs font-semibold text-accent">Account Email</p>
          <CardTitle>Change sign-in email address</CardTitle>
          <CardDescription>
            We send a single-use verification link to your new address. Your
            password and zero-knowledge encryption keys stay untouched.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form
            onSubmit={(e) => void handleRequestEmailChange(e)}
            className="space-y-4"
          >
            {emailError && (
              <AlertBanner
                variant="danger"
                onDismiss={() => setEmailError(null)}
              >
                {emailError}
              </AlertBanner>
            )}
            {emailSuccess && (
              <AlertBanner
                variant="success"
                onDismiss={() => setEmailSuccess(null)}
              >
                {emailSuccess}
              </AlertBanner>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="current-email-readonly"
                label="Current email"
                type="email"
                value={currentEmail}
                readOnly
                disabled
              />
              <Input
                id="new-email-input"
                label="New email address"
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="new-address@company.com"
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={emailBusy}
              loadingLabel="Sending verification link..."
              leftIcon={<MailIcon className="h-3.5 w-3.5" />}
            >
              Send verification link
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <p className="text-xs font-semibold text-accent">Vault &amp; Alerts</p>
          <CardTitle>Vault auto-lock &amp; email notifications</CardTitle>
          <CardDescription>
            Choose how long decrypted keys stay in browser memory when idle, and
            which zero-knowledge activity alerts Gateward emails you.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5">
          {prefError && (
            <AlertBanner variant="danger" onDismiss={() => setPrefError(null)}>
              {prefError}
            </AlertBanner>
          )}
          {prefStatus && (
            <AlertBanner
              variant="success"
              onDismiss={() => setPrefStatus(null)}
            >
              {prefStatus}
            </AlertBanner>
          )}

          <div className="max-w-sm">
            <Select
              id="vault-autolock-select"
              label="Auto-lock vault after inactivity"
              disabled={savingPref}
              value={String(prefs.vaultAutoLockMinutes)}
              onChange={(e) => {
                const raw = Number.parseInt(e.target.value, 10);
                const next: VaultAutoLockMinutes =
                  raw === 0 || raw === 15 ? raw : 60;
                void patchPreferences(
                  { vault_auto_lock_minutes: next },
                  next === 0
                    ? "Vault stays unlocked until this tab closes."
                    : `Vault will auto-lock after ${next} minutes of inactivity.`,
                );
              }}
            >
              <option value="15">15 minutes</option>
              <option value="60">60 minutes (Default)</option>
              <option value="0">Never (until tab closes)</option>
            </Select>
          </div>

          <div className="space-y-3 border-t border-border pt-4">
            <Switch
              id="pref-notify-viewed"
              checked={prefs.notifyOnTransferViewed}
              disabled={savingPref}
              onCheckedChange={(checked) =>
                void patchPreferences(
                  { notify_on_transfer_viewed: checked },
                  "Updated transfer viewed notification preference.",
                )
              }
              label="Email me when an outbound transfer is viewed"
              description="Zero-knowledge alert containing only the transfer ID (never filenames or keys)."
            />

            <Switch
              id="pref-notify-burned"
              checked={prefs.notifyOnTransferBurned}
              disabled={savingPref}
              onCheckedChange={(checked) =>
                void patchPreferences(
                  { notify_on_transfer_burned: checked },
                  "Updated automatic deletion notification preference.",
                )
              }
              label="Email me when a transfer is automatically burned or removed"
              description="Notifies you after Burn After Viewing completes, 5 failed PIN attempts trigger auto-burn, or an operator removes a link."
            />

            <Switch
              id="pref-notify-dropbox"
              checked={prefs.notifyOnDropboxSubmission}
              disabled={savingPref}
              onCheckedChange={(checked) =>
                void patchPreferences(
                  { notify_on_dropbox_submission: checked },
                  "Updated Dropbox submission notification preference.",
                )
              }
              label="Email me when someone submits files to a Dropbox"
              description="Applies to personal Dropboxes and team Dropboxes you belong to."
            />

            <Switch
              id="pref-notify-attestation"
              checked={prefs.notifyOnAttestationCompleted}
              disabled={savingPref}
              onCheckedChange={(checked) =>
                void patchPreferences(
                  { notify_on_attestation_completed: checked },
                  "Updated delivery attestation notification preference.",
                )
              }
              label="Email me when a recipient signs a delivery attestation"
              description="Alerts you or team admins when a timestamped Ed25519 delivery confirmation is recorded."
            />

            <Switch
              id="pref-notify-room"
              checked={prefs.notifyOnRoomItem}
              disabled={savingPref}
              onCheckedChange={(checked) =>
                void patchPreferences(
                  { notify_on_room_item: checked },
                  "Updated Exchange Room notification preference.",
                )
              }
              label="Email me when someone posts a file or note in an Exchange Room"
              description="Sends a quiet alert whenever another participant adds an item."
            />

            <Switch
              id="pref-notify-expiry"
              checked={prefs.notifyOnExpirySummary}
              disabled={savingPref}
              onCheckedChange={(checked) =>
                void patchPreferences(
                  { notify_on_expiry_summary: checked },
                  "Updated expiry and chase summary notification preference.",
                )
              }
              label="Email me when an expiry or Auto-Chase reminder fires"
              description="Sends a metadata-only owner summary when scheduled reminders go out (never mutes the recipient's configured reminder)."
            />

            <AlertBanner variant="info" title="Always-on security emails">
              <p>
                Email address verification links, password resets, split-key
                access codes, and account or key security alerts remain always
                enabled and cannot be turned off.
              </p>
            </AlertBanner>
          </div>
        </CardContent>
      </Card>

      <Card variant="danger">
        <CardHeader>
          <p className="text-xs font-semibold text-danger-fg">Danger Zone</p>
          <CardTitle>Delete Gateward account</CardTitle>
          <CardDescription>
            Permanently deletes your account, keys, passkeys, active sessions,
            and any personal transfers or rooms. Surviving team organizations
            and team dropboxes stay intact.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {soleOwnedOrgs.length > 0 ? (
            <AlertBanner variant="warning" title="Transfer organization ownership first">
              <p>
                You are currently the sole active owner of{" "}
                <strong>
                  {soleOwnedOrgs.map((o) => o.name).join(", ")}
                </strong>
                . Transfer ownership to another active teammate before deleting
                your account.
              </p>
              <div className="mt-3">
                <Link
                  href="/app/team"
                  className={buttonStyles({ variant: "secondary", size: "sm" })}
                >
                  Open Team settings
                </Link>
              </div>
            </AlertBanner>
          ) : (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                setDeleteError(null);
                setConfirmDeleteEmail("");
                setDeleteModalOpen(true);
              }}
            >
              Delete my account...
            </Button>
          )}
        </CardContent>
      </Card>

      <Modal
        isOpen={deleteModalOpen}
        onClose={() => {
          if (!deletingAccount) {
            setDeleteModalOpen(false);
          }
        }}
        eyebrow="Permanent Deletion"
        title="Confirm account deletion"
        description="This immediately cancels any active subscription, shreds your personal transfers and rooms, and deletes your account keys."
        preventClose={deletingAccount}
      >
        <form
          onSubmit={(e) => void handleDeleteAccount(e)}
          className="space-y-4"
        >
          <Input
            id="confirm-delete-email"
            type="email"
            label={`Type ${currentEmail} to confirm`}
            required
            value={confirmDeleteEmail}
            onChange={(e) => setConfirmDeleteEmail(e.target.value)}
            placeholder={currentEmail}
          />

          {deleteError && (
            <AlertBanner variant="danger">{deleteError}</AlertBanner>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={deletingAccount}
              onClick={() => setDeleteModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={deletingAccount}
              loadingLabel="Deleting account..."
              disabled={
                deletingAccount ||
                confirmDeleteEmail.trim().toLowerCase() !==
                  currentEmail.toLowerCase()
              }
            >
              Permanently delete account
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
