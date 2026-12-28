"use client";

import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  HelpTip,
  InboxIcon,
  Input,
  LockIcon,
  Select,
  StatusBadge,
  Tooltip,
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
  onOpenUnlockModal?: () => void;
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
  onOpenUnlockModal,
}: InboundSubmissionsTabProps) {
  const [statusFilter, setStatusFilter] = useState<
    "all" | "unviewed" | "expiring_24h" | "active" | "burned_expired"
  >("all");
  const [scopeFilter, setScopeFilter] = useState<"all" | "personal" | "org">(
    "all",
  );
  const [searchQuery, setSearchQuery] = useState("");

  if (inboundTransfers.length === 0) {
    return (
      <EmptyState
        icon={<InboxIcon className="h-5 w-5" />}
        title="No received files yet"
        description="Once a client uploads files to any of your /u/[id] links, they will appear here ready to open."
      />
    );
  }

  const hasOrgItems = inboundTransfers.some((t) => Boolean(t.organizationId));
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredInbound = inboundTransfers.filter((item) => {
    const isAvailable =
      item.liveStatus === "active" || item.liveStatus === "viewed";
    if (statusFilter === "unviewed" && (item.liveStatus !== "active" || item.downloadCount > 0)) {
      return false;
    }
    if (statusFilter === "expiring_24h") {
      const remMs = new Date(item.expiresAt).getTime() - nowMs;
      if (!isAvailable || remMs <= 0 || remMs > 86_400_000) return false;
    }
    if (statusFilter === "active" && !isAvailable) return false;
    if (
      statusFilter === "burned_expired" &&
      item.liveStatus !== "burned" &&
      item.liveStatus !== "expired"
    ) {
      return false;
    }
    if (scopeFilter === "personal" && item.organizationId) return false;
    if (scopeFilter === "org" && !item.organizationId) return false;
    if (!normalizedSearch) return true;
    return (
      item.id.toLowerCase().includes(normalizedSearch) ||
      Boolean(item.dropboxTitle?.toLowerCase().includes(normalizedSearch)) ||
      Boolean(item.checklistSlotLabel?.toLowerCase().includes(normalizedSearch))
    );
  });

  return (
    <Card padding="none">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-canvas p-0.5">
          {(
            [
              { id: "all", label: "All" },
              { id: "unviewed", label: "Unopened" },
              { id: "expiring_24h", label: "Expiring < 24h" },
              { id: "active", label: "Available" },
              { id: "burned_expired", label: "Burned / Expired" },
            ] as const
          ).map((chip) => {
            const active = statusFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(chip.id)}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? "bg-surface text-fg shadow-2xs ring-1 ring-border/80"
                    : "text-muted hover:text-fg"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasOrgItems && (
            <Select
              aria-label="Filter received submissions by scope"
              value={scopeFilter}
              onChange={(e) =>
                setScopeFilter(e.target.value as "all" | "personal" | "org")
              }
              className="w-auto py-1.5 text-xs"
            >
              <option value="all">All scopes</option>
              <option value="personal">Personal</option>
              <option value="org">Team orgs</option>
            </Select>
          )}
          <div className="w-full sm:w-56">
            <Input
              type="search"
              aria-label="Search received submissions"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search request or ID..."
              className="py-1.5 text-xs"
            />
          </div>
        </div>
      </div>

      {filteredInbound.length === 0 ? (
        <div className="p-6">
          <EmptyState
            icon={<InboxIcon className="h-5 w-5" />}
            title="No submissions match these filters"
            description="Reset your filter chips or search term to view received files."
            action={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setStatusFilter("all");
                  setScopeFilter("all");
                  setSearchQuery("");
                }}
              >
                Reset filters
              </Button>
            }
          />
        </div>
      ) : (
      <div className="divide-y divide-border">
        {filteredInbound.map((item) => {
          const isAvailable =
            item.liveStatus === "active" || item.liveStatus === "viewed";
          const isDecrypting = decryptingId === item.id;
          const isQuorumItem =
            item.quorumThreshold !== null && item.quorumThreshold >= 2;

          return (
            <div
              key={item.id}
              className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-canvas/55 sm:px-5 lg:flex-row lg:items-center lg:justify-between"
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
                  />
                  <span className="text-sm font-semibold text-fg">
                    {item.dropboxTitle ?? "File Request submission"}
                  </span>
                  {item.organizationName && (
                    <Badge variant="accent">Team · {item.organizationName}</Badge>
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
                <p className="text-xs text-muted tabular-nums">
                  {formatBytes(item.totalSizeBytes)} · {item.chunkCount}{" "}
                  {item.chunkCount === 1 ? "part" : "parts"} · Downloads:{" "}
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
                        <Tooltip
                          enabled={!keysUnlocked}
                          align="end"
                          icon={<LockIcon className="h-3.5 w-3.5 shrink-0 text-accent" />}
                          title="Vault is locked"
                          content="Unlock your vault to open team approval for this file."
                          actionLabel={onOpenUnlockModal ? "Unlock vault" : undefined}
                          onAction={onOpenUnlockModal}
                        >
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={!keysUnlocked || isDecrypting}
                            leftIcon={
                              !keysUnlocked ? (
                                <LockIcon className="h-3.5 w-3.5" />
                              ) : undefined
                            }
                            onClick={() => onOpenQuorumTab(item.id)}
                          >
                            Open team approval
                          </Button>
                        </Tooltip>
                      ) : (
                        <Tooltip
                          enabled={!keysUnlocked}
                          align="end"
                          icon={<LockIcon className="h-3.5 w-3.5 shrink-0 text-accent" />}
                          title="Vault is locked"
                          content="Unlock your vault to open and download received files."
                          actionLabel={onOpenUnlockModal ? "Unlock vault" : undefined}
                          onAction={onOpenUnlockModal}
                        >
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={isDecrypting}
                            disabled={!keysUnlocked || isDecrypting}
                            leftIcon={
                              !keysUnlocked ? (
                                <LockIcon className="h-3.5 w-3.5" />
                              ) : undefined
                            }
                            onClick={() => onDecryptSubmission(item)}
                          >
                            {isDecrypting ? "Unlocking..." : "Open & download"}
                          </Button>
                        </Tooltip>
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
      )}
    </Card>
  );
}
