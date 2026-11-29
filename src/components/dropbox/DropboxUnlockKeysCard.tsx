"use client";

import { Button, Card, CardContent, Input, KeyIcon, UnlockIcon } from "@/components/ui";

interface DropboxUnlockKeysCardProps {
  canUnlockWithPasskeyPrf: boolean;
  hasKdfSalt: boolean;
  unlockPassword: string;
  isUnlocking: boolean;
  onUnlockPasswordChange: (value: string) => void;
  onOpenUnlockModal: () => void;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
}

export function DropboxUnlockKeysCard({
  canUnlockWithPasskeyPrf,
  hasKdfSalt,
  unlockPassword,
  isUnlocking,
  onUnlockPasswordChange,
  onOpenUnlockModal,
  onSubmit,
}: DropboxUnlockKeysCardProps) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <KeyIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-fg">
              Unlock your account keys to open received files
            </p>
            <p className="text-xs text-muted">
              Your key stays inside your browser only and clears automatically
              when locked or closed.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canUnlockWithPasskeyPrf && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onOpenUnlockModal}
              leftIcon={<UnlockIcon className="h-3.5 w-3.5" />}
            >
              Unlock with passkey
            </Button>
          )}
          <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2">
            <Input
              type="password"
              required
              value={unlockPassword}
              onChange={(e) => onUnlockPasswordChange(e.target.value)}
              placeholder="Account password"
              aria-label="Account password to unlock keys"
              wrapperClassName="w-64"
              className="py-1.5 text-xs"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={isUnlocking}
              disabled={!hasKdfSalt}
            >
              {isUnlocking ? "Unlocking..." : "Unlock keys"}
            </Button>
          </form>
        </div>
      </CardContent>
    </Card>
  );
}
