"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  FingerprintIcon,
  InboxIcon,
  Input,
  Select,
  ShieldIcon,
} from "@/components/ui";
import {
  parsePortalLaunchTarget,
  type PublicFirmPortalData,
} from "@/lib/orgs/portal-shared";
import { formatBytes } from "@/lib/transfers/format";

interface FirmPortalHomeProps {
  readonly portal: PublicFirmPortalData;
  readonly holdingMode?: boolean;
}

export function FirmPortalHome({
  portal,
  holdingMode = false,
}: FirmPortalHomeProps) {
  const [launchKind, setLaunchKind] = useState<"transfer" | "room">("transfer");
  const [launchInput, setLaunchInput] = useState("");
  const [launchError, setLaunchError] = useState<string | null>(null);

  if (holdingMode || !portal.portalEnabled) {
    return (
      <Card padding="lg" className="text-center">
        <CardContent className="space-y-4 py-6">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 text-accent">
            <ShieldIcon className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold text-fg">{portal.orgName}</h1>
            <p className="mx-auto max-w-md text-sm text-fg-secondary">
              This private transfer portal uses direct encrypted invitations.
              Open the exact link provided by your contact to reveal a secret,
              upload files, or enter an Exchange Room.
            </p>
          </div>
          {portal.verifiedHostname && (
            <Badge variant="accent" size="sm">
              Verified Custom Domain · {portal.verifiedHostname}
            </Badge>
          )}
        </CardContent>
      </Card>
    );
  }

  function handleLaunchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLaunchError(null);
    const safeRelativePath = parsePortalLaunchTarget(launchInput, launchKind);
    if (!safeRelativePath) {
      setLaunchError(
        "Enter a valid transfer or room ID, /d/<id> or /r/<id> path, or Gateward invitation link.",
      );
      return;
    }
    window.location.assign(safeRelativePath);
  }

  return (
    <div className="space-y-6">
      <Card padding="lg">
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent" size="sm" dot>
              Zero-Knowledge Client Portal
            </Badge>
            {portal.verifiedHostname && (
              <Badge variant="info" size="sm">
                Verified Domain · {portal.verifiedHostname}
              </Badge>
            )}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">
            {portal.headline || `Welcome to ${portal.orgName} Secure Portal`}
          </h1>
          <p className="text-sm leading-relaxed text-fg-secondary">
            {portal.description ||
              `Send confidential records directly to ${portal.orgName} or open an encrypted transfer link. Every file is encrypted in your browser before leaving your device.`}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Send Documents Securely</CardTitle>
          <CardDescription>
            Choose a public encrypted intake portal below to submit files directly
            to {portal.orgName} without registering an account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {portal.listedDropboxes.length === 0 ? (
            <EmptyState
              icon={<InboxIcon className="h-5 w-5" />}
              title="No public dropboxes currently listed"
              description="Use a direct invitation link from your advisor or open a transfer below."
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {portal.listedDropboxes.map((box) => (
                <div
                  key={box.id}
                  className="flex flex-col justify-between gap-4 rounded-lg border border-border bg-surface-subtle p-4"
                >
                  <div className="space-y-1.5">
                    <h2 className="text-sm font-semibold text-fg">{box.title}</h2>
                    <p className="font-mono text-xs text-muted">
                      Up to {formatBytes(box.maxSizeBytes)}
                      {box.intakeCount > 0
                        ? ` · ${box.intakeCount} intake ${box.intakeCount === 1 ? "prompt" : "prompts"}`
                        : ""}
                    </p>
                  </div>
                  <div>
                    <Link
                      href={`/u/${box.id}`}
                      className={buttonStyles({
                        variant: "primary",
                        size: "sm",
                        fullWidth: true,
                      })}
                    >
                      Open Upload Portal
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Open a Transfer or Exchange Room</CardTitle>
          <CardDescription>
            Paste an invitation ID or full link. Decryption keys in the URL{" "}
            <span className="font-mono text-fg">#fragment</span> stay strictly in
            your browser.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {launchError && (
            <AlertBanner
              variant="danger"
              onDismiss={() => setLaunchError(null)}
            >
              {launchError}
            </AlertBanner>
          )}
          <form
            onSubmit={handleLaunchSubmit}
            className="grid gap-3 sm:grid-cols-4"
          >
            <Select
              id="portal-launch-kind"
              label="Type"
              value={launchKind}
              onChange={(e) =>
                setLaunchKind(e.target.value as "transfer" | "room")
              }
            >
              <option value="transfer">Transfer (/d/...)</option>
              <option value="room">Exchange Room (/r/...)</option>
            </Select>

            <Input
              id="portal-launch-target"
              label="Transfer / Room ID or Full Link"
              value={launchInput}
              onChange={(e) => setLaunchInput(e.target.value)}
              placeholder="/d/<id>#<key> or UUID"
              monospace
              wrapperClassName="sm:col-span-2"
            />

            <div className="flex items-end">
              <Button
                type="submit"
                variant="secondary"
                fullWidth
                disabled={!launchInput.trim()}
              >
                Open Link
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {portal.memberFingerprints.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <FingerprintIcon className="h-4 w-4 text-accent" />
              <CardTitle>Firm Identity Verification</CardTitle>
            </div>
            <CardDescription>
              Active X25519 recipient public key fingerprints protecting inbound
              submissions to {portal.orgName}. No personal email addresses are
              exposed publicly.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 sm:grid-cols-2">
              {portal.memberFingerprints.map((fp, idx) => (
                <div
                  key={`${fp.role}-${fp.keyVersion}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-canvas px-3 py-2 text-xs"
                >
                  <Badge variant="neutral" size="sm">
                    {fp.role} · v{fp.keyVersion}
                  </Badge>
                  <span className="font-mono text-fg">
                    {fp.fingerprintShort}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
