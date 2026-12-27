"use client";

import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import type {
  BatchDetailResponse,
  BatchSummaryItem,
} from "@/lib/batches/validation";
import {
  decodeBase64Url,
  decryptBatchLabel,
  decryptTransferLabel,
  type TransferLabelPayload,
} from "@/lib/crypto";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Modal,
  StatusBadge,
} from "@/components/ui";

interface BulkBatchHistoryPanelProps {
  batches: readonly BatchSummaryItem[];
  isLoading: boolean;
  onRefresh: () => void;
  onBatchesChange: (
    updater: (prev: BatchSummaryItem[]) => BatchSummaryItem[],
  ) => void;
}

function formatUtcTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function BulkBatchHistoryPanel({
  batches,
  isLoading,
  onRefresh,
  onBatchesChange,
}: BulkBatchHistoryPanelProps) {
  const { userId, isUnlocked, getKek, canUnlockWithPassword, canUnlockWithPasskeyPrf, openUnlockModal } =
    useVaultKey();

  const [decryptedBatchLabels, setDecryptedBatchLabels] = useState<
    Record<string, TransferLabelPayload>
  >({});
  const [drawerBatchId, setDrawerBatchId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<BatchDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [decryptedTransferLabels, setDecryptedTransferLabels] = useState<
    Record<string, TransferLabelPayload>
  >({});

  const [confirmRevokeBatch, setConfirmRevokeBatch] =
    useState<BatchSummaryItem | null>(null);
  const [isRevoking, setIsRevoking] = useState(false);
  const [actionBanner, setActionBanner] = useState<{
    variant: "success" | "danger" | "info";
    text: string;
  } | null>(null);

  useEffect(() => {
    const kek = getKek();
    if (!isUnlocked || !kek || !userId || batches.length === 0) {
      return;
    }

    let cancelled = false;
    (async () => {
      const next: Record<string, TransferLabelPayload> = {};
      for (const batch of batches) {
        if (
          batch.encryptedBatchLabel &&
          batch.creatorUserId === userId
        ) {
          try {
            const payload = await decryptBatchLabel(
              decodeBase64Url(batch.encryptedBatchLabel),
              kek,
              batch.id,
              batch.creatorUserId,
            );
            next[batch.id] = payload;
          } catch {
            // Skip unreadable labels cleanly.
          }
        }
      }
      if (!cancelled) {
        setDecryptedBatchLabels(next);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [batches, getKek, isUnlocked, userId]);

  useEffect(() => {
    const kek = getKek();
    if (
      !detailData ||
      !isUnlocked ||
      !kek ||
      !userId ||
      detailData.batch.creatorUserId !== userId
    ) {
      return;
    }

    let cancelled = false;
    (async () => {
      const next: Record<string, TransferLabelPayload> = {};
      for (const tr of detailData.transfers) {
        if (tr.encryptedSenderLabel) {
          try {
            next[tr.id] = await decryptTransferLabel(
              decodeBase64Url(tr.encryptedSenderLabel),
              kek,
              tr.id,
              userId,
            );
          } catch {
            // Keep locked placeholder cleanly.
          }
        }
      }
      if (!cancelled) {
        setDecryptedTransferLabels(next);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [detailData, getKek, isUnlocked, userId]);

  const effectiveBatchLabels = isUnlocked ? decryptedBatchLabels : {};
  const effectiveTransferLabels = isUnlocked ? decryptedTransferLabels : {};

  async function openBatchDetail(batchId: string) {
    setDrawerBatchId(batchId);
    setDetailData(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/batches/${batchId}`);
      const json = (await res.json().catch(() => null)) as
        | (BatchDetailResponse & { error?: string })
        | null;
      if (!res.ok || !json?.batch) {
        throw new Error(json?.error ?? "Unable to load batch details.");
      }
      setDetailData(json);
    } catch (error) {
      setDetailError(
        error instanceof Error ? error.message : "Failed to load batch details.",
      );
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleConfirmRevoke() {
    if (!confirmRevokeBatch || isRevoking) return;
    setIsRevoking(true);
    setActionBanner(null);

    try {
      const targetId = confirmRevokeBatch.id;
      const res = await fetch(`/api/batches/${targetId}/revoke`, {
        method: "POST",
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        already_revoked?: boolean;
        burned_transfers?: number;
        closed_dropboxes?: number;
        error?: string;
      } | null;

      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? "Failed to revoke dispatch batch.");
      }

      onBatchesChange((prev) =>
        prev.map((item) =>
          item.id === targetId
            ? {
                ...item,
                status: "revoked",
                revokedAt: new Date().toISOString(),
              }
            : item,
        ),
      );

      setConfirmRevokeBatch(null);
      setActionBanner({
        variant: "success",
        text: json.already_revoked
          ? "Batch was already revoked."
          : `Batch revoked: burned ${json.burned_transfers ?? 0} unviewed transfer${(json.burned_transfers ?? 0) === 1 ? "" : "s"} and closed ${json.closed_dropboxes ?? 0} open dropbox${(json.closed_dropboxes ?? 0) === 1 ? "" : "es"}.`,
      });
      onRefresh();
      if (drawerBatchId === targetId) {
        void openBatchDetail(targetId);
      }
    } catch (error) {
      setConfirmRevokeBatch(null);
      setActionBanner({
        variant: "danger",
        text:
          error instanceof Error ? error.message : "Failed to revoke batch.",
      });
    } finally {
      setIsRevoking(false);
    }
  }

  function renderBatchHeading(batch: BatchSummaryItem): string {
    const labelPayload = effectiveBatchLabels[batch.id];
    if (labelPayload?.label) {
      return labelPayload.label;
    }
    return `Dispatch batch #${batch.id.slice(0, 8)}`;
  }

  return (
    <Card padding="lg" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-fg">
            Recent dispatch batches
          </h3>
          <p className="text-xs text-muted">
            Track live delivery status or revoke and burn all remaining unviewed recipients in one click.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!isUnlocked && (canUnlockWithPassword || canUnlockWithPasskeyPrf) && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={openUnlockModal}
            >
              Unlock labels
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={isLoading}
            onClick={onRefresh}
          >
            Refresh
          </Button>
        </div>
      </div>

      {actionBanner && (
        <AlertBanner
          variant={actionBanner.variant}
          onDismiss={() => setActionBanner(null)}
        >
          {actionBanner.text}
        </AlertBanner>
      )}

      {isLoading && batches.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted">
          Loading dispatch batches...
        </p>
      ) : batches.length === 0 ? (
        <EmptyState
          title="No dispatch batches yet"
          description="Send a bulk file batch or dropbox invite wave above to monitor recipient status here."
        />
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {batches.map((batch) => {
            const label = renderBatchHeading(batch);
            return (
              <div
                key={batch.id}
                className="flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-canvas/70 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold text-fg">
                      {label}
                    </span>
                    <Badge
                      size="sm"
                      variant={batch.mode === "transfer" ? "accent" : "info"}
                    >
                      {batch.mode === "transfer"
                        ? "Encrypted transfer"
                        : "Dropbox invites"}
                    </Badge>
                    <Badge
                      size="sm"
                      dot
                      variant={batch.status === "active" ? "success" : "danger"}
                    >
                      {batch.status === "active" ? "Active" : "Revoked"}
                    </Badge>
                    {batch.organizationName && (
                      <Badge size="sm" variant="neutral">
                        {batch.organizationName}
                      </Badge>
                    )}
                  </div>

                  <p className="text-xs tabular-nums text-fg-secondary">
                    Created {formatUtcTimestamp(batch.createdAt)} · Dispatched{" "}
                    {batch.dispatchedCount} of {batch.recipientCount} planned
                    {batch.mode === "transfer"
                      ? ` · ${batch.counts.viewed} viewed · ${batch.counts.attested} attested · ${batch.counts.burned} burned`
                      : ` · ${batch.counts.totalDropboxes} dropbox${batch.counts.totalDropboxes === 1 ? "" : "es"} · ${batch.counts.dropboxSubmissions} upload${batch.counts.dropboxSubmissions === 1 ? "" : "s"}`}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void openBatchDetail(batch.id)}
                  >
                    Details
                  </Button>
                  {batch.status === "active" && (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => setConfirmRevokeBatch(batch)}
                    >
                      Revoke &amp; burn remaining
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Drawer
        isOpen={drawerBatchId !== null}
        onClose={() => setDrawerBatchId(null)}
        size="lg"
        eyebrow="Bulk dispatch"
        title={
          detailData ? renderBatchHeading(detailData.batch) : "Batch details"
        }
        description={
          detailData
            ? `${detailData.batch.dispatchedCount} of ${detailData.batch.recipientCount} dispatched · Created ${formatUtcTimestamp(detailData.batch.createdAt)}`
            : undefined
        }
      >
        {detailLoading ? (
          <p className="text-xs text-muted">Loading recipient statuses...</p>
        ) : detailError ? (
          <AlertBanner variant="danger">{detailError}</AlertBanner>
        ) : detailData ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {detailData.batch.mode === "transfer" ? (
                <>
                  <div className="rounded-lg border border-border bg-surface-subtle p-3">
                    <p className="text-xs text-muted">Active</p>
                    <p className="mt-0.5 text-lg font-semibold text-fg">
                      {detailData.batch.counts.active}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-surface-subtle p-3">
                    <p className="text-xs text-muted">Viewed</p>
                    <p className="mt-0.5 text-lg font-semibold text-fg">
                      {detailData.batch.counts.viewed}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-surface-subtle p-3">
                    <p className="text-xs text-muted">Attested</p>
                    <p className="mt-0.5 text-lg font-semibold text-fg">
                      {detailData.batch.counts.attested}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-surface-subtle p-3">
                    <p className="text-xs text-muted">Burned</p>
                    <p className="mt-0.5 text-lg font-semibold text-fg">
                      {detailData.batch.counts.burned}
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="rounded-lg border border-border bg-surface-subtle p-3">
                    <p className="text-xs text-muted">Dispatched</p>
                    <p className="mt-0.5 text-lg font-semibold text-fg">
                      {detailData.batch.dispatchedCount}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-surface-subtle p-3">
                    <p className="text-xs text-muted">File Requests</p>
                    <p className="mt-0.5 text-lg font-semibold text-fg">
                      {detailData.batch.counts.totalDropboxes}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-surface-subtle p-3">
                    <p className="text-xs text-muted">Client uploads</p>
                    <p className="mt-0.5 text-lg font-semibold text-fg">
                      {detailData.batch.counts.dropboxSubmissions}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-surface-subtle p-3">
                    <p className="text-xs text-muted">Status</p>
                    <p className="mt-0.5 text-sm font-semibold text-fg">
                      {detailData.batch.status === "active"
                        ? "Active"
                        : "Revoked"}
                    </p>
                  </div>
                </>
              )}
            </div>

            {detailData.transfers.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-fg-secondary">
                  Individual transfers
                </h4>
                <div className="divide-y divide-border rounded-xl border border-border">
                  {detailData.transfers.map((tr) => {
                    const decrypted = effectiveTransferLabels[tr.id];
                    return (
                      <div
                        key={tr.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="truncate font-medium text-fg">
                            {decrypted?.label || `Transfer #${tr.id.slice(0, 8)}`}
                          </p>
                          <p className="text-muted">
                            {tr.downloadCount} download
                            {tr.downloadCount === 1 ? "" : "s"} · Expires{" "}
                            {formatUtcTimestamp(tr.expiresAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {tr.requireAttestation && (
                            <Badge
                              size="sm"
                              variant={tr.attestedAt ? "success" : "neutral"}
                            >
                              {tr.attestedAt ? "Attested" : "Awaiting attestation"}
                            </Badge>
                          )}
                          <StatusBadge
                            status={
                              tr.liveStatus === "pending"
                                ? "pending"
                                : tr.liveStatus
                            }
                            size="sm"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {detailData.dropboxes.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-fg-secondary">
                  Linked File Requests
                </h4>
                <div className="divide-y divide-border rounded-xl border border-border">
                  {detailData.dropboxes.map((box) => (
                    <div
                      key={box.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate font-medium text-fg">
                          {box.title}
                        </p>
                        <p className="text-muted">
                          {box.submissionCount} / {box.maxSubmissions} submissions · Expires{" "}
                          {formatUtcTimestamp(box.expiresAt)}
                        </p>
                      </div>
                      <Badge
                        size="sm"
                        dot
                        variant={
                          box.liveStatus === "active"
                            ? "success"
                            : box.liveStatus === "closed"
                              ? "danger"
                              : "neutral"
                        }
                      >
                        {box.liveStatus === "active"
                          ? "Active"
                          : box.liveStatus === "closed"
                            ? "Closed"
                            : "Expired"}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Drawer>

      <Modal
        isOpen={confirmRevokeBatch !== null}
        onClose={() => !isRevoking && setConfirmRevokeBatch(null)}
        preventClose={isRevoking}
        eyebrow="Irreversible action"
        title="Revoke batch & burn unviewed recipients"
        description="Unviewed links (0 opens) will be immediately deleted from encrypted storage. Any per-client File Requests created by this batch will also close."
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={isRevoking}
              onClick={() => setConfirmRevokeBatch(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={isRevoking}
              onClick={() => void handleConfirmRevoke()}
            >
              Revoke &amp; burn remaining
            </Button>
          </div>
        }
      >
        <p className="text-xs leading-relaxed text-fg-secondary">
          Recipients who have already viewed their transfer or uploaded files into an earlier session will retain their completed audit record.
        </p>
      </Modal>
    </Card>
  );
}
