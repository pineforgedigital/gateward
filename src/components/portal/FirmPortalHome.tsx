"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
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
              Private client portal
            </Badge>
            {portal.verifiedHostname && (
              <Badge variant="info" size="sm">
                Verified domain · {portal.verifiedHostname}
              </Badge>
            )}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">
            {portal.headline || `Welcome to ${portal.orgName}`}
          </h1>
          <p className="text-sm leading-relaxed text-fg-secondary">
            {portal.description ||
              `Share confidential documents with ${portal.orgName} or open an invitation link. Everything stays private inside your browser before leaving your device.`}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Send files securely</CardTitle>
          <CardDescription>
            Choose an intake option below to send files directly to{" "}
            {portal.orgName} without creating an account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {portal.listedDropboxes.length === 0 ? (
            <EmptyState
              icon={<InboxIcon className="h-5 w-5" />}
              title="No public upload links listed"
              description="Use a direct invitation link from your contact or open a delivery link below."
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {portal.listedDropboxes.map((box) => (
                <div
                  key={box.id}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-surface-subtle p-4"
                >
                  <div className="space-y-1.5">
                    <h2 className="text-sm font-semibold text-fg">{box.title}</h2>
                    <p className="text-xs text-muted">
                      Up to {formatBytes(box.maxSizeBytes)}
                      {box.intakeCount > 0
                        ? ` · ${box.intakeCount} ${box.intakeCount === 1 ? "question" : "questions"}`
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
                      Send files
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
          <CardTitle>Open a shared link</CardTitle>
          <CardDescription>
            Paste the invitation link or ID sent by your contact to open files or
            join an exchange room.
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
              <option value="transfer">Delivery link</option>
              <option value="room">Exchange room</option>
            </Select>

            <Input
              id="portal-launch-target"
              label="Invitation link or ID"
              value={launchInput}
              onChange={(e) => setLaunchInput(e.target.value)}
              placeholder="Paste your invitation link or ID"
              wrapperClassName="sm:col-span-2"
            />

            <div className="flex items-end">
              <Button
                type="submit"
                variant="secondary"
                fullWidth
                disabled={!launchInput.trim()}
              >
                Open link
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {portal.memberFingerprints.length > 0 && (
        <SecurityDetailsDisclosure
          title="Verify firm encryption keys (technical)"
          summaryHint="X25519 key fingerprints"
        >
          <p className="text-xs text-muted">
            Public key fingerprints protecting inbound uploads to{" "}
            {portal.orgName}. No personal email addresses are exposed.
          </p>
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
        </SecurityDetailsDisclosure>
      )}
    </div>
  );
}
