"use client";

import { useCallback, useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import {
  AlertBanner,
  Badge,
  Button,
  CopyButton,
  DownloadIcon,
  Drawer,
  Input,
  StatusBadge,
  Textarea,
  buttonStyles,
} from "@/components/ui";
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
import type { SignedAttestationEnvelope } from "@/lib/receipts/verify";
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
    canUnlockWithPasskeyPrf,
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
  const [attestationsList, setAttestationsList] = useState<
    readonly SignedAttestationEnvelope[]
  >([]);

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
        setAttestationsList([]);
      }
    });
    void load();
    if ((item.attestationCount ?? (item.attestation ? 1 : 0)) > 0) {
      void fetch(`/api/transfers/${item.id}/attestation`, { cache: "no-store" })
        .then(async (res) => {
          if (!res.ok) return null;
          return (await res.json()) as {
            attestations?: SignedAttestationEnvelope[];
          };
        })
        .then((data) => {
          if (!cancelled && data && Array.isArray(data.attestations)) {
            setAttestationsList(data.attestations);
          }
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
    };
  }, [item]);

  const canRevoke =
    item !== null &&
    (item.liveStatus === "active" ||
      item.liveStatus === "viewed" ||
      item.liveStatus === "pending");

  const canUnlockVault = canUnlockWithPassword || canUnlockWithPasskeyPrf;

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
    <Drawer
      isOpen={Boolean(item)}
      onClose={onClose}
      side="right"
      size="lg"
      eyebrow="Transfer Inspector"
      title={item ? (decryptedLabel ? decryptedLabel.label : item.id) : ""}
      description={item ? `ID: ${item.id}` : undefined}
      footer={
        item && canRevoke ? (
          confirmBurn ? (
            <AlertBanner
              variant="danger"
              title="Permanently purge MinIO/R2 chunks and shred server key share?"
              action={
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isBurning}
                    onClick={() => setConfirmBurn(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    loading={isBurning}
                    loadingLabel="Purging..."
                    onClick={() => void handleDrawerBurn()}
                  >
                    Confirm Burn Now
                  </Button>
                </div>
              }
            >
              This action is irreversible and destroys all active chunks.
            </AlertBanner>
          ) : (
            <Button
              type="button"
              variant="danger"
              fullWidth
              onClick={() => setConfirmBurn(true)}
            >
              Burn &amp; Purge Transfer Immediately
            </Button>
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

          {/* Private KEK-Encrypted Label Card */}
          <section className="rounded-md border border-border bg-surface-subtle p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-muted">
                Private label &amp; notes
              </p>
              {item.canEditLabel && isUnlocked && !isEditingLabel && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={openLabelEditor}
                >
                  {item.encryptedSenderLabel ? "Edit Label" : "+ Add Label"}
                </Button>
              )}
            </div>

            {!item.canEditLabel ? (
              <p className="mt-2 text-xs text-muted">
                Received from a verified contact — sender private labels are
                encrypted exclusively under the sender&apos;s KEK.
              </p>
            ) : !isUnlocked ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-surface p-3">
                <p className="text-xs text-fg-secondary">
                  {item.encryptedSenderLabel
                    ? "Encrypted private label stored. Unlock Vault to decrypt or edit."
                    : "Unlock Vault to attach an encrypted private label to this transfer."}
                </p>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={!canUnlockVault}
                  onClick={openUnlockModal}
                >
                  Unlock Vault
                </Button>
              </div>
            ) : isEditingLabel ? (
              <form
                onSubmit={(e) => void handleSaveLabel(e)}
                className="mt-3 space-y-3"
              >
                <Input
                  id="drawer-label-input"
                  type="text"
                  label="Label"
                  required
                  maxLength={TRANSFER_LABEL_MAX_CHARS}
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  placeholder="e.g., Prod API Token — Acme"
                />
                <Input
                  id="drawer-tags-input"
                  type="text"
                  label={`Tags (comma-separated, max ${TRANSFER_MAX_TAGS})`}
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="client, urgent, prod"
                />
                <Textarea
                  id="drawer-note-input"
                  label="Note (optional)"
                  rows={2}
                  maxLength={TRANSFER_NOTE_MAX_CHARS}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Private context only readable with your KEK"
                />

                {labelError && (
                  <AlertBanner variant="danger">{labelError}</AlertBanner>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {item.encryptedSenderLabel ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={isSavingLabel}
                      onClick={() => void handleClearLabel()}
                    >
                      Clear Label
                    </Button>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isSavingLabel}
                      onClick={() => setIsEditingLabel(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={isSavingLabel}
                      loadingLabel="Encrypting..."
                      disabled={isSavingLabel || !labelInput.trim()}
                    >
                      Encrypt &amp; Save
                    </Button>
                  </div>
                </div>
              </form>
            ) : decryptedLabel ? (
              <div className="mt-2 space-y-2">
                <p className="text-sm font-medium text-fg">
                  {decryptedLabel.label}
                </p>
                {decryptedLabel.note && (
                  <p className="text-xs leading-relaxed text-fg-secondary">
                    {decryptedLabel.note}
                  </p>
                )}
                {decryptedLabel.tags && decryptedLabel.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {decryptedLabel.tags.map((tag) => (
                      <Badge key={tag} variant="neutral" size="sm">
                        #{tag}
                      </Badge>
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
          <dl className="grid grid-cols-2 gap-3 rounded-md border border-border bg-surface-subtle p-4 font-mono text-xs">
            <div>
              <dt className="text-[11px] text-muted uppercase">Channel</dt>
              <dd className="mt-0.5 text-fg">{getChannelDisplay(item)}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted uppercase">Live Status</dt>
              <dd className="mt-0.5 text-fg uppercase">{item.liveStatus}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted uppercase">Payload Size</dt>
              <dd className="mt-0.5 text-fg">
                {formatBytes(item.totalSizeBytes)} · {item.chunkCount}{" "}
                {item.chunkCount === 1 ? "chunk" : "chunks"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted uppercase">Reveals</dt>
              <dd className="mt-0.5 text-fg">
                {item.maxDownloads !== null
                  ? `${item.downloadCount} / ${item.maxDownloads}`
                  : item.downloadCount}
                {item.burnAfterView ? " (Burn After View)" : ""}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted uppercase">Lifecycle</dt>
              <dd className="mt-0.5 text-fg">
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
                <dd className="mt-0.5 text-fg">
                  {new Date(item.availableAt).toLocaleString()}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-[11px] text-muted uppercase">Created</dt>
              <dd className="mt-0.5 text-fg">
                {new Date(item.createdAt).toLocaleString()}
              </dd>
            </div>
          </dl>

          {/* Cryptographic Client Attestation */}
          {(item.requireAttestation || item.attestation) && (
            <section className="rounded-md border border-border bg-surface-subtle p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-muted">
                  Signed delivery confirmation
                </p>
                {(() => {
                  const reqCount = Math.max(1, item.requiredAttestationCount ?? 1);
                  const doneCount =
                    attestationsList.length > 0
                      ? attestationsList.length
                      : (item.attestationCount ?? (item.attestation ? 1 : 0));
                  if (doneCount >= reqCount) {
                    return (
                      <Badge variant="accent" size="sm">
                        {reqCount > 1
                          ? `${doneCount} of ${reqCount} signed`
                          : "Attested"}
                      </Badge>
                    );
                  }
                  if (doneCount > 0) {
                    return (
                      <Badge variant="warning" size="sm">
                        {doneCount} of {reqCount} signed
                      </Badge>
                    );
                  }
                  return (
                    <Badge variant="warning" size="sm">
                      {reqCount > 1
                        ? `0 of ${reqCount} signed`
                        : "Pending recipient attestation"}
                    </Badge>
                  );
                })()}
              </div>
              {attestationsList.length > 0 ? (
                <div className="mt-3 space-y-2.5 text-xs">
                  <p className="font-mono text-[11px] break-all text-fg-secondary">
                    SHA-256:{" "}
                    <span className="text-fg">
                      {attestationsList[0]!.receipt.payload_sha256_hex}
                    </span>
                  </p>
                  <ol className="space-y-2">
                    {attestationsList.map((att, idx) => {
                      const stepNum = att.receipt.attestation_step ?? idx + 1;
                      const prevHash = att.receipt.previous_attestation_hash;
                      return (
                        <li
                          key={`${stepNum}-${att.signature.slice(0, 12)}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-surface px-3 py-2"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="neutral" size="sm">
                                Step {stepNum} of{" "}
                                {att.receipt.required_attestation_count ??
                                  Math.max(1, item.requiredAttestationCount ?? 1)}
                              </Badge>
                              <span className="font-medium text-fg">
                                {att.receipt.signer_label ?? "Unnamed signer"}
                              </span>
                            </div>
                            <p className="font-mono text-[11px] text-muted">
                              {new Date(att.receipt.attested_at).toLocaleString()}
                              {prevHash ? ` · prev ${prevHash.slice(0, 12)}…` : ""}
                            </p>
                          </div>
                          <a
                            href={`/api/transfers/${item.id}/attestation?step=${stepNum}&download=1`}
                            download={
                              attestationsList.length > 1
                                ? `gateward-attestation-${item.id}-step-${stepNum}.json`
                                : `gateward-attestation-${item.id}.json`
                            }
                            className={buttonStyles({ variant: "secondary", size: "sm" })}
                          >
                            <DownloadIcon className="h-3.5 w-3.5" />
                            <span>JSON</span>
                          </a>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ) : item.attestation ? (
                <div className="mt-3 space-y-2 text-xs">
                  <p className="font-mono text-[11px] break-all text-fg-secondary">
                    SHA-256: <span className="text-fg">{item.attestation.payloadSha256Hex}</span>
                  </p>
                  {item.attestation.signerLabel && (
                    <p className="text-fg-secondary">
                      Signer: <span className="font-medium text-fg">{item.attestation.signerLabel}</span>
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-[11px] text-muted">
                      {new Date(item.attestation.attestedAt).toLocaleString()}
                    </span>
                    <a
                      href={`/api/transfers/${item.id}/attestation?download=1`}
                      download={`gateward-attestation-${item.id}.json`}
                      className={buttonStyles({ variant: "secondary", size: "sm" })}
                    >
                      <DownloadIcon className="h-3.5 w-3.5" />
                      <span>Download Attestation JSON</span>
                    </a>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs text-muted">
                  Recipient will be prompted to confirm payload SHA-256 upon reveal.
                </p>
              )}
            </section>
          )}

          {/* Encrypted Recipient Acknowledgement */}
          {item.acknowledgement && (
            <section className="rounded-md border border-border bg-surface-subtle p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-muted">
                  Recipient confirmation note
                </p>
                <span className="font-mono text-[11px] text-muted">
                  {new Date(item.acknowledgement.createdAt).toLocaleString()}
                </span>
              </div>
              {!isUnlocked ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-surface p-3">
                  <p className="text-xs text-fg-secondary">
                    Encrypted recipient confirmation note received. Unlock Vault
                    to decrypt.
                  </p>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={!canUnlockVault}
                    onClick={openUnlockModal}
                  >
                    Unlock Vault
                  </Button>
                </div>
              ) : ackDecryptError ? (
                <AlertBanner variant="danger" className="mt-2">
                  {ackDecryptError}
                </AlertBanner>
              ) : decryptedAck?.transferId === item.id ? (
                <AlertBanner variant="success" className="mt-2">
                  <span className="whitespace-pre-wrap text-fg">
                    {decryptedAck.message}
                  </span>
                </AlertBanner>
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
              <p className="text-xs font-semibold text-muted">
                Activity log
              </p>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/transfers/${item.id}/receipt`}
                  download={`gateward-receipt-${item.id}.json`}
                  className={buttonStyles({ variant: "outline", size: "sm" })}
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  <span>Verified deletion certificate</span>
                </a>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void fetchTimeline(item.id)}
                >
                  Refresh
                </Button>
              </div>
            </div>

            {isLoadingAudit ? (
              <p className="rounded border border-border bg-surface-subtle p-4 font-mono text-xs text-muted">
                Loading transfer lifecycle events...
              </p>
            ) : auditError ? (
              <AlertBanner variant="danger">{auditError}</AlertBanner>
            ) : auditEvents.length === 0 ? (
              <p className="rounded border border-border bg-surface-subtle p-4 font-mono text-xs text-muted">
                No audit events recorded for this transfer yet.
              </p>
            ) : (
              <ol className="space-y-2">
                {auditEvents.map((ev) => (
                  <li
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-surface-subtle px-3 py-2.5 font-mono text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-muted">#{ev.seq}</span>
                        <span className="font-semibold text-fg uppercase">
                          {ev.event_type}
                        </span>
                        <Badge variant="neutral" size="sm">
                          {ev.is_own_chain ? "My Chain" : "Peer Chain"}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted">
                        IP {ev.ip_hash_prefix}… · SHA-256{" "}
                        {ev.event_hash.slice(0, 12)}…
                      </p>
                    </div>
                    <span className="text-[11px] text-muted">
                      {new Date(ev.created_at).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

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
