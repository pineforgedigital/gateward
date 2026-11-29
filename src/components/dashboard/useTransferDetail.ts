"use client";

import { useCallback, useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  decodeBase64Url,
  decryptRecipientAck,
  encodeBase64Url,
  encryptTransferLabel,
  TRANSFER_MAX_TAGS,
  type TransferLabelPayload,
} from "@/lib/crypto";
import type { SignedAttestationEnvelope } from "@/lib/receipts/verify";
import type { DashboardTransferItem } from "@/lib/transfers/status";

export interface TransferAuditEvent {
  seq: number;
  id: string;
  is_own_chain: boolean;
  event_type: string;
  ip_hash_prefix: string;
  event_hash: string;
  created_at: string;
}

interface UseTransferDetailParams {
  item: DashboardTransferItem | null;
  decryptedLabel: TransferLabelPayload | null;
  onBurnTransfer: (transferId: string) => Promise<void>;
  onLabelUpdated: (
    transferId: string,
    encryptedSenderLabel: string | null,
    decrypted: TransferLabelPayload | null,
  ) => void;
}

export function useTransferDetail({
  item,
  decryptedLabel,
  onBurnTransfer,
  onLabelUpdated,
}: UseTransferDetailParams) {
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

  return {
    isUnlocked,
    canUnlockVault,
    openUnlockModal,
    auditEvents,
    isLoadingAudit,
    auditError,
    isEditingLabel,
    setIsEditingLabel,
    labelInput,
    setLabelInput,
    noteInput,
    setNoteInput,
    tagsInput,
    setTagsInput,
    isSavingLabel,
    labelError,
    confirmBurn,
    setConfirmBurn,
    decryptedAck,
    ackDecryptError,
    attestationsList,
    canRevoke,
    fetchTimeline,
    openLabelEditor,
    handleSaveLabel,
    handleClearLabel,
    handleDrawerBurn,
  };
}
