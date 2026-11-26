"use client";

import {
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  InboxIcon,
  StatusBadge,
} from "@/components/ui";
import type { DropboxSummaryItem } from "@/lib/dropboxes/validation";
import { formatBytes } from "@/lib/transfers/format";
import { formatRemainingTime } from "@/lib/transfers/status";

interface ActiveDropboxesTabProps {
  dropboxes: DropboxSummaryItem[];
  origin: string;
  nowMs: number;
  onCloseDropbox: (dropboxId: string) => void;
  onTogglePortalListing: (dropboxId: string, listed: boolean) => void;
  onCopyError: (msg: string) => void;
  onSwitchToInbound: () => void;
}

export function ActiveDropboxesTab({
  dropboxes,
  origin,
  nowMs,
  onCloseDropbox,
  onTogglePortalListing,
  onCopyError,
  onSwitchToInbound,
}: ActiveDropboxesTabProps) {
  if (dropboxes.length === 0) {
    return (
      <EmptyState
        icon={<InboxIcon className="h-5 w-5" />}
        title="No dropboxes created yet"
        description="Create an inbound encrypted dropbox above to collect documents from clients without accounts."
      />
    );
  }

  return (
    <Card padding="none">
      <div className="divide-y divide-border">
        {dropboxes.map((d) => {
          const isFull = d.submissionCount >= d.maxSubmissions;
          const isOpen = d.liveStatus === "active" && !isFull;
          const shareLink = origin ? `${origin}/u/${d.id}` : `/u/${d.id}`;

          return (
            <div
              key={d.id}
              className="flex flex-col gap-4 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {d.liveStatus === "closed" ? (
                    <Badge variant="danger">Closed</Badge>
                  ) : d.liveStatus === "expired" ? (
                    <StatusBadge status="expired" />
                  ) : isFull ? (
                    <Badge variant="warning">Full</Badge>
                  ) : (
                    <StatusBadge status="active" />
                  )}
                  <span className="text-sm font-semibold text-fg">
                    {d.title}
                  </span>
                  {d.organizationName && (
                    <Badge variant="info">
                      Team · {d.organizationName}
                      {d.activeRecipientCount !== null
                        ? ` · ${d.activeRecipientCount} keys`
                        : ""}
                    </Badge>
                  )}
                  {d.quorumThreshold !== null && d.quorumThreshold >= 2 && (
                    <Badge variant="warning">
                      {d.quorumThreshold}-of-N Quorum
                    </Badge>
                  )}
                  {d.listedOnPortal && (
                    <Badge variant="success">Portal Listed</Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-muted">
                  <span>ID: {d.id}</span>
                  <span>
                    Submissions: {d.submissionCount}/{d.maxSubmissions}
                  </span>
                  <span>Max: {formatBytes(d.maxSizeBytes)}</span>
                  <span>
                    {d.liveStatus === "active"
                      ? formatRemainingTime(d.expiresAt, nowMs)
                      : d.liveStatus}
                  </span>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <CopyButton
                  value={shareLink}
                  label="Copy /u/ Link"
                  copiedLabel="Copied Link"
                  variant="secondary"
                  size="sm"
                  onError={onCopyError}
                />
                {d.submissionCount > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onSwitchToInbound}
                  >
                    View Submissions
                  </Button>
                )}
                {isOpen &&
                  d.organizationId &&
                  (d.memberRole === "owner" || d.memberRole === "admin") && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        onTogglePortalListing(d.id, !d.listedOnPortal)
                      }
                    >
                      {d.listedOnPortal ? "Unlist Portal" : "List on Portal"}
                    </Button>
                  )}
                {isOpen &&
                  (!d.organizationId ||
                    d.memberRole === "owner" ||
                    d.memberRole === "admin") && (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => onCloseDropbox(d.id)}
                    >
                      Close
                    </Button>
                  )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
