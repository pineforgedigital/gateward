"use client";

import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  ConfirmModal,
  CopyButton,
  EmptyState,
  HelpTip,
  InboxIcon,
  Input,
  Select,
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
  controlBusyDropboxId?: string | null;
  onCloseDropbox: (dropboxId: string) => void;
  onToggleDropboxStatus?: (
    dropboxId: string,
    nextStatus: "active" | "paused",
  ) => void;
  onCloneDropbox?: (dropboxId: string) => void;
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
  controlBusyDropboxId = null,
  onCloseDropbox,
  onToggleDropboxStatus,
  onCloneDropbox,
  onTogglePortalListing,
  onApproveSlot,
  onRequestReplacementSlot,
  onUpdateChase,
  onCopyError,
  onSwitchToInbound,
  onOpenTemplates,
}: ActiveDropboxesTabProps) {
  const [expandedBoxId, setExpandedBoxId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "paused" | "expiring_24h" | "closed_expired"
  >("all");
  const [scopeFilter, setScopeFilter] = useState<"all" | "personal" | "org">(
    "all",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingCancelChaseId, setPendingCancelChaseId] = useState<
    string | null
  >(null);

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

  const hasOrgDropboxes = dropboxes.some((d) => Boolean(d.organizationId));
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredDropboxes = dropboxes.filter((d) => {
    if (statusFilter === "active" && d.liveStatus !== "active") return false;
    if (statusFilter === "paused" && d.liveStatus !== "paused") return false;
    if (statusFilter === "expiring_24h") {
      const remMs = new Date(d.expiresAt).getTime() - nowMs;
      if (
        (d.liveStatus !== "active" && d.liveStatus !== "paused") ||
        remMs <= 0 ||
        remMs > 86_400_000
      ) {
        return false;
      }
    }
    if (
      statusFilter === "closed_expired" &&
      d.liveStatus !== "closed" &&
      d.liveStatus !== "expired"
    ) {
      return false;
    }
    if (scopeFilter === "personal" && d.organizationId) return false;
    if (scopeFilter === "org" && !d.organizationId) return false;
    if (!normalizedSearch) return true;
    return (
      d.title.toLowerCase().includes(normalizedSearch) ||
      d.id.toLowerCase().includes(normalizedSearch) ||
      Boolean(d.organizationName?.toLowerCase().includes(normalizedSearch))
    );
  });

  return (
    <Card padding="none">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-canvas p-0.5">
          {(
            [
              { id: "all", label: "All" },
              { id: "active", label: "Active" },
              { id: "paused", label: "Paused" },
              { id: "expiring_24h", label: "Expiring < 24h" },
              { id: "closed_expired", label: "Closed / Expired" },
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
          {hasOrgDropboxes && (
            <Select
              aria-label="Filter file requests by scope"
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
              aria-label="Search file requests"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title or ID..."
              className="py-1.5 text-xs"
            />
          </div>
        </div>
      </div>

      {filteredDropboxes.length === 0 ? (
        <div className="p-6">
          <EmptyState
            icon={<InboxIcon className="h-5 w-5" />}
            title="No file requests match these filters"
            description="Reset your status, scope, or search filter to see all file requests."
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
        {filteredDropboxes.map((d) => {
          const isFull = d.submissionCount >= d.maxSubmissions;
          const isPaused = d.liveStatus === "paused";
          const isOpen = d.liveStatus === "active" && !isFull;
          const isToggleable =
            d.liveStatus === "active" || d.liveStatus === "paused";
          const isControlBusy = controlBusyDropboxId === d.id;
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
            <div key={d.id} className="space-y-3 px-4 py-4 transition-colors hover:bg-canvas/55 sm:px-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {d.liveStatus === "closed" ? (
                      <Badge variant="danger">Closed</Badge>
                    ) : d.liveStatus === "expired" ? (
                      <StatusBadge status="expired" />
                    ) : isPaused ? (
                      <Badge variant="warning">Paused</Badge>
                    ) : isFull ? (
                      <Badge variant="warning">Full</Badge>
                    ) : (
                      <StatusBadge status="active" />
                    )}
                    <span className="text-sm font-semibold text-fg">
                      {d.title}
                    </span>
                    {d.organizationName && (
                      <Badge variant="accent">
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

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-muted">
                    <span className="font-mono break-all">ID: {d.id}</span>
                    <span>
                      Submissions: {d.submissionCount}/{d.maxSubmissions}
                    </span>
                    <span>Max: {formatBytes(d.maxSizeBytes)}</span>
                    <span>
                      {d.liveStatus === "active" || d.liveStatus === "paused"
                        ? formatRemainingTime(d.expiresAt, nowMs)
                        : d.liveStatus}
                    </span>
                  </div>
                  {slots.length > 0 && (
                    <div className="flex max-w-xs items-center gap-2.5 pt-1">
                      <progress
                        className="gw-progress h-1.5 flex-1"
                        value={approvedCount}
                        max={slots.length}
                        aria-label={`Checklist approval progress for ${d.title}`}
                      />
                      <span className="shrink-0 text-[11px] font-medium tabular-nums text-fg-secondary">
                        {approvedCount}/{slots.length} approved
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col items-start gap-2 lg:items-end">
                  <div className="flex flex-wrap items-center gap-2">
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
                      label="Copy upload link"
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
                        variant="primary"
                        size="sm"
                        onClick={onSwitchToInbound}
                      >
                        View Submissions
                      </Button>
                    )}
                  </div>

                  {(isOpen || isToggleable || Boolean(onCloneDropbox)) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isOpen &&
                        d.organizationId &&
                        (d.memberRole === "owner" || d.memberRole === "admin") && (
                          <Button
                            type="button"
                            variant="outline"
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
                              variant="outline"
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
                              onClick={() => setPendingCancelChaseId(d.id)}
                            >
                              Cancel reminders
                            </Button>
                          </>
                        )}
                      {isToggleable && canManageSlots && onToggleDropboxStatus && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isControlBusy}
                          loading={isControlBusy}
                          onClick={() =>
                            onToggleDropboxStatus(
                              d.id,
                              isPaused ? "active" : "paused",
                            )
                          }
                        >
                          {isPaused ? "Resume intake" : "Pause intake"}
                        </Button>
                      )}
                      {onCloneDropbox && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isControlBusy}
                          onClick={() => onCloneDropbox(d.id)}
                        >
                          Clone
                        </Button>
                      )}
                      {isToggleable &&
                        (!d.organizationId ||
                          d.memberRole === "owner" ||
                          d.memberRole === "admin") && (
                          <div className="flex items-center gap-1">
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
                  )}
                </div>
              </div>

              {isExpanded && slots.length > 0 && (
                <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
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
      )}
      <ConfirmModal
        isOpen={Boolean(pendingCancelChaseId)}
        onClose={() => {
          if (!chaseBusyDropboxId) setPendingCancelChaseId(null);
        }}
        eyebrow="Automatic reminders"
        title="Cancel remaining client reminders?"
        description="Stops all scheduled email reminders for this File Request. Existing uploads and your upload link stay active."
        confirmLabel="Cancel reminders"
        loading={Boolean(
          pendingCancelChaseId && chaseBusyDropboxId === pendingCancelChaseId,
        )}
        loadingLabel="Cancelling..."
        onConfirm={() => {
          if (!pendingCancelChaseId || !onUpdateChase) return;
          onUpdateChase(pendingCancelChaseId, "cancel");
          setPendingCancelChaseId(null);
        }}
      />
    </Card>
  );
}
