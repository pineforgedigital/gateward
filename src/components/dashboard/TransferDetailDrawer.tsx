"use client";

import { useCallback, useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  decodeBase64Url,
  decryptRecipientAck,
  encodeBase64Url,
  encryptTransferLabel,
  TRANSFER_LABEL_MAX_CHARS,
  TRANSFER_MAX_TAGS,
  TRANSFER_NOTE_MAX_CHARS,
  type TransferLabelPayload,
} from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";
import {
  type DashboardTransferItem,
  formatRemainingTime,
} from "@/lib/transfers/status";

interface TransferAuditEvent {
  seq: number;
  id: string;
  is_own_chain: boolean;
  event_type: string;
  ip_hash_prefix: string;
  event_hash: string;
  created_at: string;
}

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
}

function getChannelDisplay(item: DashboardTransferItem): string {
  if (item.direction === "outbound_link") {
    return item.deliveryMode === "split_key_email"
      ? "Split-Key Email"
      : "Outbound Magic Link";
  }
  if (item.direction === "inbound_dropbox") {
    return "Inbound Dropbox";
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
}: TransferDetailDrawerProps) {
  const {
    userId,
    isUnlocked,
    canUnlockWithPassword,
    getKek,
    getPrivateKey,
    openUnlockModal,
  } = useVaultKey();

  const [auditEvents, setAuditEvents] = useState<TransferAuditEvent[]>([]);
  const [isLoadingAudit, setIsLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [isEditingLabel, setIsEditingLabel] = useState(false);
  const [labelInput, setLabelInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [isSavingLabel, setIsSavingLabel] = useState(false);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [confirmBurn, setConfirmBurn] = useState(false);
  const [decryptedAck, setDecryptedAck] = useState<{
    transferId: string;
    message: string;
  } | null>(null);
  const [ackDecryptError, setAckDecryptError] = useState<string | null>(null);

  useEffect(() => {
    const ack = item?.acknowledgement;
    const transferId = item?.id;
    const privKey = getPrivateKey();

    let cancelled = false;
    if (!ack || !transferId || !isUnlocked || !privKey) {
      void Promise.resolve().then(() => {
        if (!cancelled) {
          setDecryptedAck(null);
          setAckDecryptError(null);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    async function decryptAckNote(
      targetTransferId: string,
      ephPubB64u: string,
      cipherB64u: string,
      senderPrivKey: Uint8Array<ArrayBuffer>,
    ) {
      try {
        const message = await decryptRecipientAck(
          decodeBase64Url(ephPubB64u),
          decodeBase64Url(cipherB64u),
          senderPrivKey,
          targetTransferId,
        );
        if (!cancelled) {
          setDecryptedAck({ transferId: targetTransferId, message });
          setAckDecryptError(null);
        }
      } catch {
        if (!cancelled) {
          setDecryptedAck(null);
          setAckDecryptError(
            "Unable to decrypt recipient confirmation note with the active key.",
          );
        }
      }
    }

    void decryptAckNote(
      transferId,
      ack.ephemeralPublicKey,
      ack.encryptedAck,
      privKey,
    );

    return () => {
      cancelled = true;
    };
  }, [item, isUnlocked, getPrivateKey]);

  const fetchTimeline = useCallback(async (transferId: string) => {
    setIsLoadingAudit(true);
    setAuditError(null);
    try {
      const res = await fetch(`/api/audit?transfer_id=${transferId}`);
      if (!res.ok) {
        throw new Error(`Could not load audit trail (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as { events: TransferAuditEvent[] };
      setAuditEvents(data.events);
    } catch (error) {
      setAuditError(
        error instanceof Error ? error.message : "Failed to load audit trail.",
      );
    } finally {
      setIsLoadingAudit(false);
    }
  }, []);

  useEffect(() => {
    if (!item) return;

    let cancelled = false;
    async function load() {
      if (!item) return;
      try {
        const res = await fetch(`/api/audit?transfer_id=${item.id}`);
        if (!res.ok) {
          throw new Error(`Could not load audit trail (HTTP ${res.status}).`);
        }
        const data = (await res.json()) as { events: TransferAuditEvent[] };
        if (!cancelled) {
          setAuditEvents(data.events);
          setAuditError(null);
          setIsLoadingAudit(false);
        }
      } catch (error) {
        if (!cancelled) {
          setAuditError(
            error instanceof Error
              ? error.message
              : "Failed to load audit trail.",
          );
          setIsLoadingAudit(false);
        }
      }
    }

    void Promise.resolve().then(() => {
      if (!cancelled) {
        setIsLoadingAudit(true);
        setAuditError(null);
        setIsEditingLabel(false);
        setConfirmBurn(false);
        setLabelError(null);
      }
    });
    void load();

    return () => {
      cancelled = true;
    };
  }, [item]);

  useEffect(() => {
    if (!item) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [item, onClose]);

  if (!item) {
    return null;
  }

  const canRevoke =
    item.liveStatus === "active" ||
    item.liveStatus === "viewed" ||
    item.liveStatus === "pending";

  function openLabelEditor() {
    setLabelInput(decryptedLabel?.label ?? "");
    setNoteInput(decryptedLabel?.note ?? "");
    setTagsInput(decryptedLabel?.tags?.join(", ") ?? "");
    setLabelError(null);
    setIsEditingLabel(true);
  }

  async function handleSaveLabel(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item || isSavingLabel) return;
    const kek = getKek();
    if (!isUnlocked || !kek || !userId) {
      setLabelError("Unlock your Vault keys first to encrypt this label.");
      return;
    }

    const trimmedLabel = labelInput.trim();
    if (!trimmedLabel) {
      setLabelError("Enter a label title or use Clear Label to remove it.");
      return;
    }

    setIsSavingLabel(true);
    setLabelError(null);
    try {
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
        .slice(0, TRANSFER_MAX_TAGS);

      const payload: TransferLabelPayload = {
        version: 1,
        label: trimmedLabel,
        ...(noteInput.trim() ? { note: noteInput.trim() } : {}),
        ...(tags.length > 0 ? { tags } : {}),
      };

      const ciphertext = await encryptTransferLabel(
        payload,
        kek,
        item.id,
        userId,
      );
      const encoded = encodeBase64Url(ciphertext);

      const res = await fetch(`/api/transfers/${item.id}/label`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ encrypted_sender_label: encoded }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        encrypted_sender_label?: string | null;
      } | null;

      if (!res.ok) {
        throw new Error(json?.error ?? "Failed to save encrypted label.");
      }

      onLabelUpdated(
        item.id,
        json?.encrypted_sender_label ?? encoded,
        payload,
      );
      setIsEditingLabel(false);
    } catch (error) {
      setLabelError(
        error instanceof Error
          ? error.message
          : "Could not encrypt or save private label.",
      );
    } finally {
      setIsSavingLabel(false);
    }
  }

  async function handleClearLabel() {
    if (!item || isSavingLabel) return;
    setIsSavingLabel(true);
    setLabelError(null);
    try {
      const res = await fetch(`/api/transfers/${item.id}/label`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ encrypted_sender_label: null }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(json?.error ?? "Failed to clear private label.");
      }
      onLabelUpdated(item.id, null, null);
      setIsEditingLabel(false);
    } catch (error) {
      setLabelError(
        error instanceof Error ? error.message : "Failed to clear label.",
      );
    } finally {
      setIsSavingLabel(false);
    }
  }

  async function handleDrawerBurn() {
    if (!item) return;
    await onBurnTransfer(item.id);
    setConfirmBurn(false);
    await fetchTimeline(item.id);
  }

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-transfer-title"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-xl flex-col justify-between overflow-y-auto border-l border-border bg-surface p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-6">
          {/* Header */}
          <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
            <div className="min-w-0">
              <p className="font-mono text-xs tracking-widest text-accent uppercase">
                Transfer Inspector
              </p>
              <h2
                id="drawer-transfer-title"
                className="mt-1 truncate text-lg font-semibold text-zinc-50"
              >
                {decryptedLabel ? decryptedLabel.label : item.id}
              </h2>
              {decryptedLabel && (
                <p className="mt-0.5 font-mono text-xs break-all text-muted">
                  {item.id}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded border border-border bg-elevated px-2.5 py-1 font-mono text-xs text-muted hover:text-zinc-100"
            >
              Close
            </button>
          </div>

          {/* Private KEK-Encrypted Label Card */}
          <section className="rounded-md border border-border bg-canvas p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-xs text-muted uppercase">
                Zero-Knowledge Label &amp; Notes
              </p>
              {item.canEditLabel && isUnlocked && !isEditingLabel && (
                <button
                  type="button"
                  onClick={openLabelEditor}
                  className="rounded border border-border bg-elevated px-2.5 py-1 font-mono text-[11px] text-zinc-200 hover:border-accent/60 hover:text-accent"
                >
                  {item.encryptedSenderLabel ? "Edit Label" : "+ Add Label"}
                </button>
              )}
            </div>

            {!item.canEditLabel ? (
              <p className="mt-2 text-xs text-muted">
                Received from a verified contact—sender private labels are
                encrypted exclusively under the sender&apos;s KEK.
              </p>
            ) : !isUnlocked ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-surface p-3">
                <p className="text-xs text-zinc-400">
                  {item.encryptedSenderLabel
                    ? "Encrypted private label stored. Unlock Vault to decrypt or edit."
                    : "Unlock Vault to attach an encrypted private label to this transfer."}
                </p>
                <button
                  type="button"
                  disabled={!canUnlockWithPassword}
                  onClick={openUnlockModal}
                  className="rounded bg-accent px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                >
                  Unlock Vault
                </button>
              </div>
            ) : isEditingLabel ? (
              <form onSubmit={handleSaveLabel} className="mt-3 space-y-3">
                <div>
                  <label
                    htmlFor="drawer-label-input"
                    className="block font-mono text-[11px] text-muted uppercase"
                  >
                    Label
                  </label>
                  <input
                    id="drawer-label-input"
                    type="text"
                    required
                    maxLength={TRANSFER_LABEL_MAX_CHARS}
                    value={labelInput}
                    onChange={(e) => setLabelInput(e.target.value)}
                    placeholder="e.g., Prod API Token — Acme"
                    className="mt-1 w-full rounded border border-border bg-surface px-3 py-1.5 text-sm text-zinc-100 focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="drawer-tags-input"
                    className="block font-mono text-[11px] text-muted uppercase"
                  >
                    Tags (comma-separated, max {TRANSFER_MAX_TAGS})
                  </label>
                  <input
                    id="drawer-tags-input"
                    type="text"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="client, urgent, prod"
                    className="mt-1 w-full rounded border border-border bg-surface px-3 py-1.5 text-xs text-zinc-100 focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="drawer-note-input"
                    className="block font-mono text-[11px] text-muted uppercase"
                  >
                    Note (optional)
                  </label>
                  <textarea
                    id="drawer-note-input"
                    rows={2}
                    maxLength={TRANSFER_NOTE_MAX_CHARS}
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Private context only readable with your KEK"
                    className="mt-1 w-full rounded border border-border bg-surface px-3 py-1.5 text-xs text-zinc-100 focus:border-accent focus:outline-none"
                  />
                </div>

                {labelError && (
                  <p className="rounded border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-xs text-danger">
                    {labelError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {item.encryptedSenderLabel ? (
                    <button
                      type="button"
                      disabled={isSavingLabel}
                      onClick={handleClearLabel}
                      className="rounded border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-xs text-danger hover:bg-danger/20 disabled:opacity-40"
                    >
                      Clear Label
                    </button>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isSavingLabel}
                      onClick={() => setIsEditingLabel(false)}
                      className="rounded border border-border bg-elevated px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-500"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingLabel || !labelInput.trim()}
                      className="rounded bg-accent px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                    >
                      {isSavingLabel ? "Encrypting..." : "Encrypt & Save"}
                    </button>
                  </div>
                </div>
              </form>
            ) : decryptedLabel ? (
              <div className="mt-2 space-y-2">
                <p className="text-sm font-medium text-zinc-100">
                  {decryptedLabel.label}
                </p>
                {decryptedLabel.note && (
                  <p className="text-xs leading-relaxed text-zinc-400">
                    {decryptedLabel.note}
                  </p>
                )}
                {decryptedLabel.tags && decryptedLabel.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {decryptedLabel.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded border border-border bg-elevated px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted">
                No private label attached yet.
              </p>
            )}
          </section>

          {/* Telemetry & Security Properties */}
          <dl className="grid grid-cols-2 gap-3 rounded-md border border-border bg-canvas p-4 font-mono text-xs">
            <div>
              <dt className="text-[11px] text-muted uppercase">Channel</dt>
              <dd className="mt-0.5 text-zinc-100">{getChannelDisplay(item)}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted uppercase">Live Status</dt>
              <dd className="mt-0.5 text-zinc-100 uppercase">
                {item.liveStatus}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted uppercase">Payload Size</dt>
              <dd className="mt-0.5 text-zinc-100">
                {formatBytes(item.totalSizeBytes)} · {item.chunkCount}{" "}
                {item.chunkCount === 1 ? "chunk" : "chunks"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted uppercase">Reveals</dt>
              <dd className="mt-0.5 text-zinc-100">
                {item.maxDownloads !== null
                  ? `${item.downloadCount} / ${item.maxDownloads}`
                  : item.downloadCount}
                {item.burnAfterView ? " (Burn After View)" : ""}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted uppercase">Lifecycle</dt>
              <dd className="mt-0.5 text-zinc-100">
                {item.liveStatus === "burned" || item.liveStatus === "expired"
                  ? item.storagePurgedAt
                    ? "Storage purged"
                    : "Purge queued"
                  : formatRemainingTime(item.expiresAt, nowMs)}
              </dd>
            </div>
            {item.availableAt && (
              <div>
                <dt className="text-[11px] text-muted uppercase">
                  Release / Embargo
                </dt>
                <dd className="mt-0.5 text-zinc-100">
                  {new Date(item.availableAt).toLocaleString()}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-[11px] text-muted uppercase">Created</dt>
              <dd className="mt-0.5 text-zinc-100">
                {new Date(item.createdAt).toLocaleString()}
              </dd>
            </div>
          </dl>

          {/* Encrypted Recipient Acknowledgement */}
          {item.acknowledgement && (
            <section className="rounded-md border border-border bg-canvas p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-xs text-muted uppercase">
                  Recipient Confirmation Note (X25519 Encrypted)
                </p>
                <span className="font-mono text-[11px] text-muted">
                  {new Date(item.acknowledgement.createdAt).toLocaleString()}
                </span>
              </div>
              {!isUnlocked ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-surface p-3">
                  <p className="text-xs text-zinc-400">
                    Encrypted recipient confirmation note received. Unlock Vault
                    to decrypt.
                  </p>
                  <button
                    type="button"
                    disabled={!canUnlockWithPassword}
                    onClick={openUnlockModal}
                    className="rounded bg-accent px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                  >
                    Unlock Vault
                  </button>
                </div>
              ) : ackDecryptError ? (
                <p className="mt-2 text-xs text-danger">{ackDecryptError}</p>
              ) : decryptedAck?.transferId === item.id ? (
                <p className="mt-2 rounded border border-accent/30 bg-accent/10 p-3 text-xs leading-relaxed whitespace-pre-wrap text-emerald-100">
                  {decryptedAck.message}
                </p>
              ) : (
                <p className="mt-2 font-mono text-xs text-muted">
                  Decrypting note in RAM...
                </p>
              )}
            </section>
          )}

          {/* Inline Chained Audit Trail & Signed Shredding Receipt */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-xs tracking-wider text-muted uppercase">
                Hash-Chained Audit Trail
              </p>
              <div className="flex items-center gap-3">
                <a
                  href={`/api/transfers/${item.id}/receipt`}
                  download={`gateward-receipt-${item.id}.json`}
                  className="font-mono text-[11px] text-zinc-300 hover:text-accent hover:underline"
                >
                  Download Ed25519 Receipt
                </a>
                <button
                  type="button"
                  onClick={() => fetchTimeline(item.id)}
                  className="font-mono text-[11px] text-accent hover:underline"
                >
                  Refresh
                </button>
              </div>
            </div>

            {isLoadingAudit ? (
              <p className="rounded border border-border bg-canvas p-4 font-mono text-xs text-muted">
                Loading transfer lifecycle events...
              </p>
            ) : auditError ? (
              <p className="rounded border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                {auditError}
              </p>
            ) : auditEvents.length === 0 ? (
              <p className="rounded border border-border bg-canvas p-4 font-mono text-xs text-muted">
                No audit events recorded for this transfer yet.
              </p>
            ) : (
              <ol className="space-y-2">
                {auditEvents.map((ev) => (
                  <li
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-canvas px-3 py-2.5 font-mono text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-muted">#{ev.seq}</span>
                        <span className="font-semibold text-zinc-100 uppercase">
                          {ev.event_type}
                        </span>
                        <span className="rounded border border-border bg-elevated px-1.5 py-0.5 text-[10px] text-muted">
                          {ev.is_own_chain ? "My Chain" : "Peer Chain"}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted">
                        IP {ev.ip_hash_prefix}… · SHA-256{" "}
                        {ev.event_hash.slice(0, 12)}…
                      </p>
                    </div>
                    <span className="text-[11px] text-zinc-400">
                      {new Date(ev.created_at).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {/* Kill Switch Footer */}
        {canRevoke && (
          <div className="mt-6 border-t border-border pt-4">
            {confirmBurn ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-danger/40 bg-danger/10 p-3">
                <p className="text-xs text-rose-200">
                  Permanently purge MinIO/R2 chunks and shred server key share?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isBurning}
                    onClick={() => setConfirmBurn(false)}
                    className="rounded border border-border bg-elevated px-3 py-1.5 text-xs text-zinc-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isBurning}
                    onClick={handleDrawerBurn}
                    className="rounded bg-danger px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-rose-400 disabled:opacity-50"
                  >
                    {isBurning ? "Purging..." : "Confirm Burn Now"}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmBurn(true)}
                className="w-full rounded-md border border-danger/40 bg-danger/10 px-4 py-2 text-xs font-semibold text-danger transition-colors hover:bg-danger/20"
              >
                Burn &amp; Purge Transfer Immediately
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
