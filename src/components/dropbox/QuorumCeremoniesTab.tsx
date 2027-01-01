"use client";

import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  KeyIcon,
  LockIcon,
  StatusBadge,
  Tooltip,
} from "@/components/ui";
import type { InboundTransferSummaryItem } from "@/lib/dropboxes/validation";
import { formatBytes } from "@/lib/transfers/format";
import { formatRemainingTime } from "@/lib/transfers/status";
import type { TransferCeremonyState } from "@/components/dropbox/types";

interface QuorumCeremoniesTabProps {
  quorumItems: InboundTransferSummaryItem[];
  userId: string | null;
  keysUnlocked: boolean;
  nowMs: number;
  activeCeremonyTransferId: string | null;
  ceremoniesByTransfer: Record<string, TransferCeremonyState>;
  ceremonyBusyKey: string | null;
  hasLocalCeremonyKey: (ceremonyId: string) => boolean;
  onLoadCeremonies: (transferId: string) => void;
  onStartCeremony: (transferId: string) => void;
  onApproveCeremony: (
    transferId: string,
    ceremonyId: string,
    ceremonyPublicKeyB64: string,
  ) => void;
  onFinalizeCeremony: (
    item: InboundTransferSummaryItem,
    ceremonyId: string,
  ) => void;
  onOpenUnlockModal?: () => void;
}

export function QuorumCeremoniesTab({
  quorumItems,
  userId,
  keysUnlocked,
  nowMs,
  activeCeremonyTransferId,
  ceremoniesByTransfer,
  ceremonyBusyKey,
  hasLocalCeremonyKey,
  onLoadCeremonies,
  onStartCeremony,
  onApproveCeremony,
  onFinalizeCeremony,
  onOpenUnlockModal,
}: QuorumCeremoniesTabProps) {
  if (quorumItems.length === 0) {
    return (
      <EmptyState
        icon={<KeyIcon className="h-5 w-5" />}
        title="No team-approval files waiting"
        description="Team file requests configured with multi-member approval will appear here."
      />
    );
  }

  return (
    <div className="space-y-4">
      {quorumItems.map((item) => {
        const state = ceremoniesByTransfer[item.id];
        const isExpanded = activeCeremonyTransferId === item.id || Boolean(state);

        return (
          <Card key={item.id}>
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    status={
                      item.liveStatus === "viewed" ? "viewed" : "active"
                    }
                    label={item.liveStatus}
                  />
                  <CardTitle className="text-base">
                    {item.dropboxTitle ?? "Team Approval submission"}
                  </CardTitle>
                  {item.organizationName && (
                    <Badge variant="accent">Team · {item.organizationName}</Badge>
                  )}
                  <Badge variant="warning">
                    Team approval ({item.quorumThreshold}-of-N)
                  </Badge>
                </div>
                <p className="font-mono text-xs tabular-nums text-muted">
                  {item.id} · {formatBytes(item.totalSizeBytes)} ·{" "}
                  {formatRemainingTime(item.expiresAt, nowMs)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Tooltip
                  enabled={!keysUnlocked}
                  align="end"
                  icon={<LockIcon className="h-3.5 w-3.5 shrink-0 text-accent" />}
                  title="Vault is locked"
                  content="Unlock your vault to refresh team approval requests."
                  actionLabel={onOpenUnlockModal ? "Unlock vault" : undefined}
                  onAction={onOpenUnlockModal}
                >
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!keysUnlocked}
                    onClick={() => onLoadCeremonies(item.id)}
                  >
                    {state?.loading ? "Loading..." : "Refresh approvals"}
                  </Button>
                </Tooltip>
                <Tooltip
                  enabled={!keysUnlocked}
                  align="end"
                  icon={<LockIcon className="h-3.5 w-3.5 shrink-0 text-accent" />}
                  title="Vault is locked"
                  content="Unlock your vault to request team approval to open this file."
                  actionLabel={onOpenUnlockModal ? "Unlock vault" : undefined}
                  onAction={onOpenUnlockModal}
                >
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={ceremonyBusyKey !== null || !keysUnlocked}
                    onClick={() => onStartCeremony(item.id)}
                  >
                    {ceremonyBusyKey === `start-${item.id}`
                      ? "Starting..."
                      : "Request unlock"}
                  </Button>
                </Tooltip>
              </div>
            </CardHeader>

            {isExpanded && (
              <CardContent className="space-y-3 border-t border-border pt-4 text-xs">
                {state?.loading && (
                  <p className="font-mono text-muted">
                    Loading active Team Approvals...
                  </p>
                )}
                {state?.error && (
                  <AlertBanner variant="danger">{state.error}</AlertBanner>
                )}
                {!state?.loading && (state?.ceremonies.length ?? 0) === 0 && (
                  <p className="text-muted">
                    No active approval requests. Start one to invite teammate
                    approvals.
                  </p>
                )}
                {state?.ceremonies.map((c) => {
                  const isInitiator = c.initiator_user_id === userId;
                  const hasApproved = c.approvals.some(
                    (a) => a.approver_user_id === userId,
                  );
                  const localKeyPresent = hasLocalCeremonyKey(c.id);
                  const thresholdMet = c.valid_total_shares >= c.required_shares;

                  return (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas px-4 py-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="text-xs font-medium text-fg">
                          Initiated by {c.initiator_email}
                        </p>
                        <div className="flex max-w-xs items-center gap-2.5">
                          <progress
                            className="gw-progress h-1.5 flex-1"
                            value={Math.min(c.valid_total_shares, c.required_shares)}
                            max={Math.max(1, c.required_shares)}
                            aria-label="Multi-person approval progress"
                          />
                          <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-fg-secondary">
                            {c.valid_total_shares}/{c.required_shares} approvals
                          </span>
                        </div>
                        <p className="font-mono text-[11px] text-muted">
                          Request {c.id.slice(0, 8)} ·{" "}
                          {c.approvals.length > 0
                            ? `Approved by ${c.approvals.map((a) => a.approver_email).join(", ")}`
                            : "Waiting for teammate approval"}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {!isInitiator && !hasApproved && (
                          <Tooltip
                            enabled={!keysUnlocked}
                            align="end"
                            icon={<LockIcon className="h-3.5 w-3.5 shrink-0 text-accent" />}
                            title="Vault is locked"
                            content="Unlock your vault to approve unlocking this file."
                            actionLabel={onOpenUnlockModal ? "Unlock vault" : undefined}
                            onAction={onOpenUnlockModal}
                          >
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={ceremonyBusyKey !== null || !keysUnlocked}
                              onClick={() =>
                                onApproveCeremony(
                                  item.id,
                                  c.id,
                                  c.ceremony_public_key,
                                )
                              }
                            >
                              {ceremonyBusyKey === `approve-${c.id}`
                                ? "Approving..."
                                : "Approve unlock"}
                            </Button>
                          </Tooltip>
                        )}
                        {!isInitiator && hasApproved && (
                          <Badge variant="accent">Approved</Badge>
                        )}
                        {isInitiator && (
                          <Tooltip
                            enabled={!keysUnlocked}
                            align="end"
                            icon={<LockIcon className="h-3.5 w-3.5 shrink-0 text-accent" />}
                            title="Vault is locked"
                            content="Unlock your vault to complete approval and open this file."
                            actionLabel={onOpenUnlockModal ? "Unlock vault" : undefined}
                            onAction={onOpenUnlockModal}
                          >
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              disabled={
                                ceremonyBusyKey !== null ||
                                !localKeyPresent ||
                                !thresholdMet ||
                                !keysUnlocked
                              }
                              onClick={() => onFinalizeCeremony(item, c.id)}
                            >
                              {ceremonyBusyKey === `finalize-${c.id}`
                                ? "Finalizing..."
                                : localKeyPresent
                                  ? "Complete & unlock"
                                  : "Open on requesting device"}
                            </Button>
                          </Tooltip>
                        )}
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            )}
          </Card>
        );
      })}
    </div>
  );
}
