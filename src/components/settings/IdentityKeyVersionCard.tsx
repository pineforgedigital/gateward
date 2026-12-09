"use client";

import { useState } from "react";
import type { UserVaultKeyVersion } from "@/components/app/VaultKeyProvider";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmModal,
} from "@/components/ui";

interface IdentityKeyVersionCardProps {
  activeKeyVersion: number;
  keyVersions: readonly UserVaultKeyVersion[];
  isUnlocked: boolean;
  rotatingKey: boolean;
  keyRotateError: string | null;
  onDismissError: () => void;
  keyRotateSuccess: string | null;
  onDismissSuccess: () => void;
  onRotateIdentityKey: () => void;
}

export function IdentityKeyVersionCard({
  activeKeyVersion,
  keyVersions,
  isUnlocked,
  rotatingKey,
  keyRotateError,
  onDismissError,
  keyRotateSuccess,
  onDismissSuccess,
  onRotateIdentityKey,
}: IdentityKeyVersionCardProps) {
  const [confirmRotateOpen, setConfirmRotateOpen] = useState(false);

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-accent">Forward Secrecy</p>
          <CardTitle>
            Identity Key Version (v{activeKeyVersion})
          </CardTitle>
          <CardDescription>
            Rotate your File Request &amp; contact public key while keeping
            historical versions decrypt-only so older inbound deliveries stay
            readable.
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={rotatingKey}
          disabled={rotatingKey}
          onClick={() => {
            if (!isUnlocked) {
              onRotateIdentityKey();
            } else {
              setConfirmRotateOpen(true);
            }
          }}
        >
          {rotatingKey
            ? "Rotating key..."
            : isUnlocked
              ? "Rotate Identity Key"
              : "Unlock vault to rotate key"}
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {keyRotateError && (
          <AlertBanner variant="danger" onDismiss={onDismissError}>
            {keyRotateError}
          </AlertBanner>
        )}
        {keyRotateSuccess && (
          <AlertBanner variant="success" onDismiss={onDismissSuccess}>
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

      <ConfirmModal
        isOpen={confirmRotateOpen}
        onClose={() => {
          if (!rotatingKey) setConfirmRotateOpen(false);
        }}
        eyebrow="Forward secrecy key rotation"
        title={`Rotate Identity Key from v${activeKeyVersion} to v${activeKeyVersion + 1}?`}
        description="Creates a fresh public key for future File Requests and contact deliveries while keeping prior versions available for decrypting existing items."
        confirmLabel="Rotate Identity Key"
        variant="primary"
        loading={rotatingKey}
        loadingLabel="Rotating key..."
        onConfirm={() => {
          setConfirmRotateOpen(false);
          onRotateIdentityKey();
        }}
      />
    </Card>
  );
}
