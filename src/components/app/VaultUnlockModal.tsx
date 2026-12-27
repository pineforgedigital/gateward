"use client";

import { useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  FingerprintIcon,
  Input,
  KeyIcon,
  Modal,
  ShieldIcon,
} from "@/components/ui";

interface VaultUnlockModalProps {
  isOpen: boolean;
  canUnlock: boolean;
  canUnlockWithPasskeyPrf?: boolean;
  onUnlock: (password: string) => Promise<void>;
  onUnlockWithPasskeyPrf?: () => Promise<void>;
  onClose: () => void;
}

export function VaultUnlockModal({
  isOpen,
  canUnlock,
  canUnlockWithPasskeyPrf = false,
  onUnlock,
  onUnlockWithPasskeyPrf,
  onClose,
}: VaultUnlockModalProps) {
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPrfUnlocking, setIsPrfUnlocking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const busy = isSubmitting || isPrfUnlocking;

  function handleDismiss() {
    if (busy) return;
    setPassword("");
    setErrorMessage(null);
    onClose();
  }

  async function handlePasskeyPrfUnlock() {
    if (!onUnlockWithPasskeyPrf || busy) return;
    setIsPrfUnlocking(true);
    setErrorMessage(null);
    try {
      await onUnlockWithPasskeyPrf();
      setPassword("");
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Passkey PRF unlock failed. Use your account password below.",
      );
    } finally {
      setIsPrfUnlocking(false);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || busy || !canUnlock) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await onUnlock(password);
      setPassword("");
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Could not unlock vault keys. Check your account password.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleDismiss}
      eyebrow="Private access"
      title="Unlock private titles & files"
      description="Enter your account password or use a passkey to open encrypted folder titles and received files in this browser. Your keys never leave your device."
      preventClose={busy}
      size="md"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="accent" size="sm" dot>
            Unlocked in this browser only
          </Badge>
          {canUnlockWithPasskeyPrf && (
            <Badge variant="neutral" size="sm">
              Biometric unlock ready
            </Badge>
          )}
        </div>

        {canUnlockWithPasskeyPrf && onUnlockWithPasskeyPrf && (
          <div className="space-y-3 pt-1">
            <Button
              type="button"
              variant="primary"
              fullWidth
              loading={isPrfUnlocking}
              loadingLabel="Waiting for Biometric / Security Key..."
              disabled={busy}
              onClick={handlePasskeyPrfUnlock}
              leftIcon={<FingerprintIcon className="h-4 w-4" />}
            >
              Unlock with Passkey (Touch ID / Windows Hello)
            </Button>

            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-border" />
              <span className="text-xs text-muted">
                or unlock with account password
              </span>
              <div className="h-px flex-1 bg-border" />
            </div>
          </div>
        )}

        {!canUnlock ? (
          <AlertBanner variant="warning" title="Password key slot unavailable">
            This account does not currently have a password-wrapped key slot
            configured for local unlock.
          </AlertBanner>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              id="vault-unlock-password"
              type="password"
              label="Account Password"
              required
              data-dialog-autofocus={!canUnlockWithPasskeyPrf ? "true" : undefined}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your account password"
            />

            {errorMessage && (
              <AlertBanner variant="danger">{errorMessage}</AlertBanner>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                <ShieldIcon className="h-3.5 w-3.5 text-accent" />
                <span>Encrypted locally in this browser</span>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleDismiss}
                  disabled={busy}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={canUnlockWithPasskeyPrf ? "secondary" : "primary"}
                  size="sm"
                  loading={isSubmitting}
                  loadingLabel="Unlocking keys..."
                  disabled={busy || password.length === 0}
                  leftIcon={<KeyIcon className="h-3.5 w-3.5" />}
                >
                  Unlock Vault
                </Button>
              </div>
            </div>
          </form>
        )}

        {!canUnlock && errorMessage && (
          <AlertBanner variant="danger">{errorMessage}</AlertBanner>
        )}
      </div>
    </Modal>
  );
}
