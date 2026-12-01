"use client";

import {
  Badge,
  Button,
  Card,
  EmptyState,
  HelpTip,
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
  reviewBusySlotId?: string | null;
  nowMs: number;
  onDecryptSubmission: (item: InboundTransferSummaryItem) => void;
  onOpenQuorumTab: (transferId: string) => void;
  onBurnSubmission: (transferId: string) => void;
  onApproveSlot?: (dropboxId: string, slotId: string) => void;
  onRequestReplacementSlot?: (dropboxId: string, slotId: string, slotLabel: string) => void;
}

export function InboundSubmissionsTab({
  inboundTransfers,
  keysUnlocked,
  decryptingId,
  reviewBusySlotId = null,
  nowMs,
  onDecryptSubmission,
  onOpenQuorumTab,
  onBurnSubmission,
  onApproveSlot,
  onRequestReplacementSlot,
}: InboundSubmissionsTabProps) {
  if (inboundTransfers.length === 0) {
    return (
      <EmptyState
        icon={<InboxIcon className="h-5 w-5" />}
        title="No received files yet"
        description="Once a client uploads files to any of your /u/[id] links, they will appear here ready to open."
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
                    {item.dropboxTitle ?? "File Request submission"}
                  </span>
                  {item.organizationName && (
                    <Badge variant="info">Team · {item.organizationName}</Badge>
                  )}
                  {isQuorumItem && (
                    <Badge variant="warning">
                      Team approval ({item.quorumThreshold}-of-N)
                    </Badge>
                  )}
                  {item.checklistSlotLabel && (
                    <Badge
                      variant={
                        item.checklistSlotStatus === "approved"
                          ? "success"
                          : item.checklistSlotStatus === "replacement_requested"
                            ? "warning"
                            : "accent"
                      }
                    >
                      Slot: {item.checklistSlotLabel}
                      {item.checklistSlotStatus === "approved"
                        ? " (Approved)"
                        : item.checklistSlotStatus === "replacement_requested"
                          ? " (Replacement requested)"
                          : ""}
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
                          Open team approval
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
                          {isDecrypting ? "Unlocking..." : "Open & download"}
                        </Button>
                      )
                    ) : (
                      <Badge variant="neutral">Uploaded before you joined</Badge>
                    )}
                    {item.canBurn && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => onBurnSubmission(item.id)}
                        >
                          Burn now
                        </Button>
                        <HelpTip
                          align="end"
                          label="About Burn now"
                          text="Permanently deletes this received submission and its encrypted files from storage."
                        />
                      </div>
                    )}
                    {item.dropboxId &&
                      item.checklistSlotId &&
                      item.canBurn &&
                      (item.checklistSlotStatus === "submitted" ||
                        item.checklistSlotStatus === "replacement_requested") && (
                        <>
                          {onApproveSlot && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              loading={reviewBusySlotId === item.checklistSlotId}
                              disabled={reviewBusySlotId === item.checklistSlotId}
                              onClick={() =>
                                onApproveSlot(
                                  item.dropboxId!,
                                  item.checklistSlotId!,
                                )
                              }
                            >
                              Approve slot
                            </Button>
                          )}
                          {onRequestReplacementSlot && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={reviewBusySlotId === item.checklistSlotId}
                              onClick={() =>
                                onRequestReplacementSlot(
                                  item.dropboxId!,
                                  item.checklistSlotId!,
                                  item.checklistSlotLabel ?? "Document slot",
                                )
                              }
                            >
                              Request replacement
                            </Button>
                          )}
                        </>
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
