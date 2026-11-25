"use client";

import {
  Badge,
  Button,
  Card,
  EmptyState,
  InboxIcon,
  StatusBadge,
} from "@/components/ui";
import type { InboundTransferSummaryItem } from "@/lib/dropboxes/validation";
import { formatBytes } from "@/lib/transfers/format";
import { formatRemainingTime } from "@/lib/transfers/status";

interface InboundSubmissionsTabProps {
  inboundTransfers: InboundTransferSummaryItem[];
  keysUnlocked: boolean;
  decryptingId: string | null;
  nowMs: number;
  onDecryptSubmission: (item: InboundTransferSummaryItem) => void;
  onOpenQuorumTab: (transferId: string) => void;
  onBurnSubmission: (transferId: string) => void;
}

export function InboundSubmissionsTab({
  inboundTransfers,
  keysUnlocked,
  decryptingId,
  nowMs,
  onDecryptSubmission,
  onOpenQuorumTab,
  onBurnSubmission,
}: InboundSubmissionsTabProps) {
  if (inboundTransfers.length === 0) {
    return (
      <EmptyState
        icon={<InboxIcon className="h-5 w-5" />}
        title="No inbound submissions received yet"
        description="Once a client uploads files to any of your /u/[id] dropboxes, their zero-knowledge submissions will appear here."
      />
    );
  }

  return (
    <Card padding="none">
      <div className="divide-y divide-border">
        {inboundTransfers.map((item) => {
          const isAvailable =
            item.liveStatus === "active" || item.liveStatus === "viewed";
          const isDecrypting = decryptingId === item.id;
          const isQuorumItem =
            item.quorumThreshold !== null && item.quorumThreshold >= 2;

          return (
            <div
              key={item.id}
              className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    status={
                      item.liveStatus === "burned"
                        ? "burned"
                        : item.liveStatus === "expired"
                          ? "expired"
                          : item.liveStatus === "viewed"
                            ? "viewed"
                            : "active"
                    }
                    label={item.liveStatus}
                  />
                  <span className="text-sm font-semibold text-fg">
                    {item.dropboxTitle ?? "Dropbox submission"}
                  </span>
                  {item.organizationName && (
                    <Badge variant="info">Team · {item.organizationName}</Badge>
                  )}
                  {isQuorumItem && (
                    <Badge variant="warning">
                      {item.quorumThreshold}-of-N Quorum
                    </Badge>
                  )}
                  <span className="font-mono text-xs text-muted">{item.id}</span>
                </div>
                <p className="font-mono text-xs text-muted">
                  {formatBytes(item.totalSizeBytes)} · {item.chunkCount}{" "}
                  {item.chunkCount === 1 ? "chunk" : "chunks"} · Downloads:{" "}
                  {item.downloadCount} ·{" "}
                  {isAvailable
                    ? formatRemainingTime(item.expiresAt, nowMs)
                    : item.storagePurgedAt
                      ? "Storage purged"
                      : item.liveStatus}
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {isAvailable && (
                  <>
                    {item.hasKeyEnvelope ? (
                      isQuorumItem ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!keysUnlocked || isDecrypting}
                          onClick={() => onOpenQuorumTab(item.id)}
                        >
                          Open Quorum Ceremony
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          loading={isDecrypting}
                          disabled={!keysUnlocked || isDecrypting}
                          onClick={() => onDecryptSubmission(item)}
                        >
                          {isDecrypting ? "Decrypting..." : "Decrypt & Download"}
                        </Button>
                      )
                    ) : (
                      <Badge variant="neutral">Uploaded before you joined</Badge>
                    )}
                    {item.canBurn && (
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() => onBurnSubmission(item.id)}
                      >
                        Revoke / Burn
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
