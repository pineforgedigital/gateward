"use client";

import { TransferAuditTimelineSection } from "@/components/dashboard/TransferAuditTimelineSection";
import { TransferPrivateLabelSection } from "@/components/dashboard/TransferPrivateLabelSection";
import { TransferVerificationSections } from "@/components/dashboard/TransferVerificationSections";
import { useTransferDetail } from "@/components/dashboard/useTransferDetail";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import {
  AlertBanner,
  Badge,
  Button,
  CopyButton,
  Drawer,
  HelpTip,
  Select,
  StatusBadge,
} from "@/components/ui";
import type { TransferLabelPayload } from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";
import {
  type DashboardTransferItem,
  formatRemainingTime,
} from "@/lib/transfers/status";

interface TransferDetailDrawerProps {
  item: DashboardTransferItem | null;
  decryptedLabel: TransferLabelPayload | null;
  nowMs: number;
  isBurning: boolean;
  onClose: () => void;
  onBurnTransfer: (transferId: string) => Promise<void>;
  onLabelUpdated: (
    transferId: string,
    encryptedSenderLabel: string | null,
    decrypted: TransferLabelPayload | null,
  ) => void;
  onTransferUpdated?: (
    transferId: string,
    patch: Partial<DashboardTransferItem>,
  ) => void;
}

function getChannelDisplay(item: DashboardTransferItem): string {
  if (item.direction === "outbound_link") {
    return item.deliveryMode === "split_key_email"
      ? "Email Verification"
      : "Private Link";
  }
  if (item.direction === "inbound_dropbox") {
    return "File Request";
  }
  return "Verified Contact Drop";
}

export function TransferDetailDrawer({
  item,
  decryptedLabel,
  nowMs,
  isBurning,
  onClose,
  onBurnTransfer,
  onLabelUpdated,
  onTransferUpdated,
}: TransferDetailDrawerProps) {
  const detail = useTransferDetail({
    item,
    decryptedLabel,
    onBurnTransfer,
    onLabelUpdated,
    onTransferUpdated,
  });

  const canAdjustSettings =
    item !== null &&
    item.status === "active" &&
    new Date(item.expiresAt).getTime() > nowMs &&
    item.direction === "outbound_link";

  const creationCeilingMs = item
    ? Math.min(
        new Date(item.createdAt).getTime() +
          (item.effectiveMaxTtlSeconds ?? 2_592_000) * 1000,
        nowMs + (item.effectiveMaxTtlSeconds ?? 2_592_000) * 1000,
      )
    : 0;
  const currentExpiresMs = item ? new Date(item.expiresAt).getTime() : 0;
  const canExtend24h =
    canAdjustSettings && currentExpiresMs + 86_400_000 <= creationCeilingMs;
  const canExtend3d =
    canAdjustSettings && currentExpiresMs + 259_200_000 <= creationCeilingMs;
  const canShorten1h =
    canAdjustSettings &&
    currentExpiresMs > nowMs + 3_900_000 &&
    (!item?.availableAt ||
      nowMs + 3_600_000 > new Date(item.availableAt).getTime());
  const nextViewCap =
    item && item.maxDownloads !== null
      ? item.maxDownloads + 1
      : item
        ? Math.max(2, item.downloadCount + 2)
        : 2;
  const canAddView = canAdjustSettings && nextViewCap <= 25;

  return (
    <Drawer
      isOpen={Boolean(item)}
      onClose={onClose}
      side="right"
      size="lg"
      eyebrow="Transfer Inspector"
      title={item ? (decryptedLabel ? decryptedLabel.label : item.id) : ""}
      description={item ? `ID: ${item.id}` : undefined}
      footer={
        item && detail.canRevoke ? (
          detail.confirmBurn ? (
            <AlertBanner
              variant="danger"
              title="Permanently delete this transfer and its encrypted files?"
              action={
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isBurning}
                    onClick={() => detail.setConfirmBurn(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    loading={isBurning}
                    loadingLabel="Purging..."
                    onClick={() => void detail.handleDrawerBurn()}
                  >
                    Confirm Burn Now
                  </Button>
                </div>
              }
            >
              This action cannot be undone. Recipients will immediately lose
              access.
            </AlertBanner>
          ) : (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="danger"
                fullWidth
                onClick={() => detail.setConfirmBurn(true)}
              >
                Burn now
              </Button>
              <HelpTip
                align="end"
                title="Delete link now"
                label="About Burn now"
                text="Immediately disables this link and permanently deletes the encrypted files from storage."
              />
            </div>
          )
        ) : undefined
      }
    >
      {item && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={item.liveStatus} />
              <Badge variant="neutral" size="sm">
                {getChannelDisplay(item)}
              </Badge>
            </div>
            <CopyButton
              value={item.id}
              label="Copy ID"
              copiedLabel="Copied ID"
              variant="outline"
              size="sm"
            />
          </div>

          <TransferPrivateLabelSection
            item={item}
            decryptedLabel={decryptedLabel}
            isUnlocked={detail.isUnlocked}
            canUnlockVault={detail.canUnlockVault}
            isEditingLabel={detail.isEditingLabel}
            labelInput={detail.labelInput}
            tagsInput={detail.tagsInput}
            noteInput={detail.noteInput}
            isSavingLabel={detail.isSavingLabel}
            labelError={detail.labelError}
            onOpenUnlockModal={detail.openUnlockModal}
            onOpenLabelEditor={detail.openLabelEditor}
            onCancelEdit={() => detail.setIsEditingLabel(false)}
            onLabelInputChange={detail.setLabelInput}
            onTagsInputChange={detail.setTagsInput}
            onNoteInputChange={detail.setNoteInput}
            onSaveLabel={(e) => void detail.handleSaveLabel(e)}
            onClearLabel={() => void detail.handleClearLabel()}
          />

          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border text-xs">
            <div className="bg-surface px-3.5 py-2.5">
              <dt className="text-[11px] font-medium text-muted">Channel</dt>
              <dd className="mt-0.5 font-medium text-fg">{getChannelDisplay(item)}</dd>
            </div>
            <div className="bg-surface px-3.5 py-2.5">
              <dt className="text-[11px] font-medium text-muted">Status</dt>
              <dd className="mt-0.5 font-medium capitalize text-fg">{item.liveStatus}</dd>
            </div>
            <div className="bg-surface px-3.5 py-2.5">
              <dt className="text-[11px] font-medium text-muted">Size</dt>
              <dd className="mt-0.5 tabular-nums text-fg">
                {formatBytes(item.totalSizeBytes)} · {item.chunkCount}{" "}
                {item.chunkCount === 1 ? "part" : "parts"}
              </dd>
            </div>
            <div className="bg-surface px-3.5 py-2.5">
              <dt className="text-[11px] font-medium text-muted">Opens</dt>
              <dd className="mt-0.5 tabular-nums text-fg">
                {item.maxDownloads !== null
                  ? `${item.downloadCount} / ${item.maxDownloads}`
                  : item.downloadCount}
                {item.burnAfterView ? " (Delete after viewing)" : ""}
              </dd>
            </div>
            <div className="bg-surface px-3.5 py-2.5">
              <dt className="text-[11px] font-medium text-muted">Lifecycle</dt>
              <dd className="mt-0.5 tabular-nums text-fg">
                {item.liveStatus === "burned" || item.liveStatus === "expired"
                  ? item.storagePurgedAt
                    ? "Storage purged"
                    : "Purge queued"
                  : formatRemainingTime(item.expiresAt, nowMs)}
              </dd>
            </div>
            {item.availableAt && (
              <div className="bg-surface px-3.5 py-2.5">
                <dt className="text-[11px] font-medium text-muted">
                  Scheduled release
                </dt>
                <dd className="mt-0.5 tabular-nums text-fg">
                  {new Date(item.availableAt).toLocaleString()}
                </dd>
              </div>
            )}
            <div className="bg-surface px-3.5 py-2.5">
              <dt className="text-[11px] font-medium text-muted">Created</dt>
              <dd className="mt-0.5 tabular-nums text-fg">
                {new Date(item.createdAt).toLocaleString()}
              </dd>
            </div>
          </dl>

          {canAdjustSettings && item && (
            <details className="rounded-xl border border-border bg-surface p-4">
              <summary className="cursor-pointer select-none text-xs font-semibold text-fg">
                Adjust expiration &amp; view limits
              </summary>
              <div className="mt-3 space-y-3">
                <p className="text-xs text-muted">
                  Maximum allowed expiration under your plan &amp; policy:{" "}
                  <span className="font-medium text-fg">
                    {new Date(creationCeilingMs).toLocaleString()}
                  </span>
                </p>

                {detail.settingsError && (
                  <AlertBanner
                    variant="danger"
                    onDismiss={() => detail.setSettingsError(null)}
                  >
                    {detail.settingsError}
                  </AlertBanner>
                )}
                {detail.settingsStatus && (
                  <AlertBanner
                    variant="success"
                    onDismiss={() => detail.setSettingsStatus(null)}
                  >
                    {detail.settingsStatus}
                  </AlertBanner>
                )}

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!canExtend24h || detail.isSavingSettings}
                    loading={detail.isSavingSettings}
                    onClick={() =>
                      void detail.handleUpdateSettings({ extendSeconds: 86_400 })
                    }
                  >
                    +24 hours
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!canExtend3d || detail.isSavingSettings}
                    onClick={() =>
                      void detail.handleUpdateSettings({ extendSeconds: 259_200 })
                    }
                  >
                    +3 days
                  </Button>
                  {canShorten1h && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={detail.isSavingSettings}
                      onClick={() =>
                        void detail.handleUpdateSettings({
                          expiresAt: new Date(nowMs + 3_600_000).toISOString(),
                        })
                      }
                    >
                      Shorten to 1h
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!canAddView || detail.isSavingSettings}
                    onClick={() =>
                      void detail.handleUpdateSettings({
                        maxDownloads: nextViewCap,
                      })
                    }
                  >
                    {item.maxDownloads !== null
                      ? `+1 view (to ${nextViewCap})`
                      : `Cap at ${nextViewCap} views`}
                  </Button>
                </div>

                <div className="max-w-xs">
                  <Select
                    id={`drawer-max-views-${item.id}`}
                    label="Maximum views"
                    disabled={detail.isSavingSettings}
                    value={
                      item.maxDownloads === null
                        ? "unlimited"
                        : String(item.maxDownloads)
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      void detail.handleUpdateSettings({
                        maxDownloads:
                          val === "unlimited" ? null : Number.parseInt(val, 10),
                      });
                    }}
                    className="py-1.5 text-xs"
                  >
                    <option value="unlimited">Unlimited until expiry</option>
                    {[1, 2, 3, 5, 10, 25].map((cap) => (
                      <option
                        key={cap}
                        value={String(cap)}
                        disabled={cap <= item.downloadCount}
                      >
                        {cap} {cap === 1 ? "view (Burn after viewing)" : "views"}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            </details>
          )}

          <TransferVerificationSections
            item={item}
            attestationsList={detail.attestationsList}
            decryptedSignaturesByStep={detail.decryptedSignaturesByStep}
            signatureDecryptError={detail.signatureDecryptError}
            isUnlocked={detail.isUnlocked}
            canUnlockVault={detail.canUnlockVault}
            ackDecryptError={detail.ackDecryptError}
            decryptedAck={detail.decryptedAck}
            onOpenUnlockModal={detail.openUnlockModal}
          />

          <TransferAuditTimelineSection
            transferId={item.id}
            auditEvents={detail.auditEvents}
            isLoadingAudit={detail.isLoadingAudit}
            auditError={detail.auditError}
            onRefresh={() => void detail.fetchTimeline(item.id)}
          />

          <SecurityDetailsDisclosure
            items={[
              { label: "Delivery ID", value: item.id, mono: true },
              {
                label: "Audit protection",
                value: "SHA-256 hash-chained events & Ed25519 signed receipt",
              },
            ]}
          />
        </div>
      )}
    </Drawer>
  );
}
