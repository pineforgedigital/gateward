"use client";

import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  HelpTip,
  InboxIcon,
  StatusBadge,
} from "@/components/ui";
import type {
  ChecklistSlotStatus,
  DropboxSummaryItem,
} from "@/lib/dropboxes/validation";
import { buildFileRequestEmailReadyBlock } from "@/lib/transfers/email-ready-block";
import { formatBytes } from "@/lib/transfers/format";
import { formatRemainingTime } from "@/lib/transfers/status";

interface ActiveDropboxesTabProps {
  dropboxes: DropboxSummaryItem[];
  origin: string;
  nowMs: number;
  reviewBusySlotId?: string | null;
  chaseBusyDropboxId?: string | null;
  onCloseDropbox: (dropboxId: string) => void;
  onTogglePortalListing: (dropboxId: string, listed: boolean) => void;
  onApproveSlot?: (dropboxId: string, slotId: string) => void;
  onRequestReplacementSlot?: (dropboxId: string, slotId: string, slotLabel: string) => void;
  onUpdateChase?: (dropboxId: string, action: "pause" | "resume" | "cancel") => void;
  onCopyError: (msg: string) => void;
  onSwitchToInbound: () => void;
  onOpenTemplates?: () => void;
}

const SLOT_STATUS_BADGE: Record<
  ChecklistSlotStatus,
  { variant: "neutral" | "info" | "success" | "warning"; label: string }
> = {
  pending: { variant: "neutral", label: "Needed" },
  submitted: { variant: "info", label: "Uploaded" },
  approved: { variant: "success", label: "Approved" },
  replacement_requested: { variant: "warning", label: "Replacement requested" },
};

export function ActiveDropboxesTab({
  dropboxes,
  origin,
  nowMs,
  reviewBusySlotId = null,
  chaseBusyDropboxId = null,
  onCloseDropbox,
  onTogglePortalListing,
  onApproveSlot,
  onRequestReplacementSlot,
  onUpdateChase,
  onCopyError,
  onSwitchToInbound,
  onOpenTemplates,
}: ActiveDropboxesTabProps) {
  const [expandedBoxId, setExpandedBoxId] = useState<string | null>(null);
  if (dropboxes.length === 0) {
    return (
      <EmptyState
        icon={<InboxIcon className="h-5 w-5" />}
        title="No file requests created yet"
        description="Create a file request above or start in 10 seconds from a Tax, Legal, or Vendor starter template pack so clients can upload documents without an account."
        action={
          onOpenTemplates ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onOpenTemplates}
            >
              Browse starter template packs
            </Button>
          ) : undefined
        }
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
          const slots = d.checklistSlots ?? [];
          const approvedCount = slots.filter((s) => s.status === "approved").length;
          const canManageSlots =
            !d.organizationId ||
            d.memberRole === "owner" ||
            d.memberRole === "admin";
          const schedules = d.reminderSchedules ?? [];
          const pendingSchedules = schedules.filter(
            (s) => s.status === "pending",
          );
          const hasChase = Boolean(d.chaseEnabled) || schedules.length > 0;
          const isChaseBusy = chaseBusyDropboxId === d.id;
          const isExpanded = expandedBoxId === d.id;

          return (
            <div key={d.id} className="space-y-3 px-5 py-4">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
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
                        Team approval ({d.quorumThreshold}-of-N)
                      </Badge>
                    )}
                    {d.listedOnPortal && (
                      <Badge variant="success">Portal Listed</Badge>
                    )}
                    {slots.length > 0 && (
                      <Badge
                        variant={
                          approvedCount === slots.length ? "success" : "accent"
                        }
                      >
                        {approvedCount} of {slots.length} approved
                      </Badge>
                    )}
                    {hasChase && (
                      <Badge
                        variant={
                          d.chaseCancelledAt
                            ? "neutral"
                            : d.chasePausedAt
                              ? "warning"
                              : pendingSchedules.length > 0
                                ? "info"
                                : "success"
                        }
                      >
                        {d.chaseCancelledAt
                          ? "Reminders cancelled"
                          : d.chasePausedAt
                            ? "Reminders paused"
                            : pendingSchedules.length > 0
                              ? `Automatic Reminders (${pendingSchedules.length} left)`
                              : "Reminders complete"}
                      </Badge>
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
                  {slots.length > 0 && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        setExpandedBoxId(isExpanded ? null : d.id)
                      }
                    >
                      {isExpanded
                        ? "Hide checklist"
                        : `Checklist (${slots.length})`}
                    </Button>
                  )}
                  <CopyButton
                    value={shareLink}
                    label="Copy /u/ Link"
                    copiedLabel="Copied Link"
                    variant="secondary"
                    size="sm"
                    onError={onCopyError}
                  />
                  {isOpen && (
                    <CopyButton
                      value={buildFileRequestEmailReadyBlock({
                        title: d.title,
                        shareUrl: shareLink,
                        expiresAt: d.expiresAt,
                        maxSizeBytes: d.maxSizeBytes,
                        organizationName: d.organizationName,
                        checklistLabels: slots.map((slot) => slot.label),
                      })}
                      label="Copy Email-Ready Block"
                      copiedLabel="Copied email block"
                      variant="secondary"
                      size="sm"
                      onError={onCopyError}
                    />
                  )}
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
                    canManageSlots &&
                    hasChase &&
                    !d.chaseCancelledAt &&
                    pendingSchedules.length > 0 &&
                    onUpdateChase && (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={isChaseBusy}
                          onClick={() =>
                            onUpdateChase(
                              d.id,
                              d.chasePausedAt ? "resume" : "pause",
                            )
                          }
                        >
                          {d.chasePausedAt
                            ? "Resume reminders"
                            : "Pause reminders"}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isChaseBusy}
                          onClick={() => onUpdateChase(d.id, "cancel")}
                        >
                          Cancel reminders
                        </Button>
                      </>
                    )}
                  {isOpen &&
                    (!d.organizationId ||
                      d.memberRole === "owner" ||
                      d.memberRole === "admin") && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => onCloseDropbox(d.id)}
                        >
                          Close
                        </Button>
                        <HelpTip
                          align="end"
                          label="About closing a File Request"
                          text="Stops new client uploads on this link right away without deleting files you already received."
                        />
                      </div>
                    )}
                </div>
              </div>

              {isExpanded && slots.length > 0 && (
                <div className="divide-y divide-border rounded-xl border border-border bg-surface-subtle">
                  {slots.map((slot) => {
                    const statusBadge = SLOT_STATUS_BADGE[slot.status];
                    const canReviewSlot =
                      canManageSlots &&
                      (slot.status === "submitted" ||
                        slot.status === "replacement_requested");
                    const isBusy = reviewBusySlotId === slot.id;

                    return (
                      <div
                        key={slot.id}
                        className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-fg">
                              {slot.label}
                            </span>
                            <Badge size="sm" variant={statusBadge.variant} dot>
                              {statusBadge.label}
                            </Badge>
                            {!slot.required && (
                              <Badge size="sm" variant="neutral">
                                Optional
                              </Badge>
                            )}
                            {slot.acceptedExtensions &&
                              slot.acceptedExtensions.length > 0 && (
                                <Badge size="sm" variant="neutral">
                                  {slot.acceptedExtensions
                                    .map((e) => `.${e}`)
                                    .join(", ")}
                                  {slot.strictExtensions ? " (strict)" : ""}
                                </Badge>
                              )}
                          </div>
                          {slot.description && (
                            <p className="text-xs text-muted">
                              {slot.description}
                            </p>
                          )}
                          {slot.instructions && (
                            <p className="text-xs text-fg-secondary">
                              {slot.instructions}
                            </p>
                          )}
                          {slot.status === "replacement_requested" &&
                            slot.reviewNote && (
                              <p className="text-xs text-warning-fg">
                                Replacement note: {slot.reviewNote}
                              </p>
                            )}
                        </div>

                        {canReviewSlot && (
                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            {onApproveSlot && (
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                loading={isBusy}
                                disabled={isBusy}
                                onClick={() => onApproveSlot(d.id, slot.id)}
                              >
                                Approve
                              </Button>
                            )}
                            {onRequestReplacementSlot && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={isBusy}
                                onClick={() =>
                                  onRequestReplacementSlot(
                                    d.id,
                                    slot.id,
                                    slot.label,
                                  )
                                }
                              >
                                Request replacement
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
