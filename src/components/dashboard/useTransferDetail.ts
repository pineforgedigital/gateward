"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  decodeBase64Url,
  decryptAttestationSignature,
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
  onTransferUpdated?: (
    transferId: string,
    patch: Partial<DashboardTransferItem>,
  ) => void;
}

export function useTransferDetail({
  item,
  decryptedLabel,
  onBurnTransfer,
  onLabelUpdated,
  onTransferUpdated,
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
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsStatus, setSettingsStatus] = useState<string | null>(null);
  const [decryptedAck, setDecryptedAck] = useState<{
    transferId: string;
    message: string;
  } | null>(null);
  const [ackDecryptError, setAckDecryptError] = useState<string | null>(null);
  const [attestationsList, setAttestationsList] = useState<
    readonly SignedAttestationEnvelope[]
  >([]);
  const [signatureEnvelopes, setSignatureEnvelopes] = useState<
    Record<string, { ephemeral_public_key: string; encrypted_signature: string }>
  >({});
  const [decryptedSignaturesByStep, setDecryptedSignaturesByStep] = useState<
    Record<number, { blob: Blob; blobUrl: string }>
  >({});
  const [signatureDecryptError, setSignatureDecryptError] = useState<
    string | null
  >(null);
  const activeSignatureUrlsRef = useRef<Set<string>>(new Set());

  const revokeAllSignatureUrls = useCallback(() => {
    for (const url of activeSignatureUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    activeSignatureUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    window.addEventListener("pagehide", revokeAllSignatureUrls);
    return () => {
      window.removeEventListener("pagehide", revokeAllSignatureUrls);
      revokeAllSignatureUrls();
    };
  }, [revokeAllSignatureUrls]);

  const selectedItemId = item?.id ?? null;
  const ackEphemeralKey = item?.acknowledgement?.ephemeralPublicKey ?? null;
  const ackCiphertext = item?.acknowledgement?.encryptedAck ?? null;
  const selectedAttestationCount =
    item?.attestationCount ?? (item?.attestation ? 1 : 0);

  useEffect(() => {
    const privKey = getPrivateKey();

    let cancelled = false;
    if (!ackEphemeralKey || !ackCiphertext || !selectedItemId || !isUnlocked || !privKey) {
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
      selectedItemId,
      ackEphemeralKey,
      ackCiphertext,
      privKey,
    );

    return () => {
      cancelled = true;
    };
  }, [selectedItemId, ackEphemeralKey, ackCiphertext, isUnlocked, getPrivateKey]);

  useEffect(() => {
    const transferId = selectedItemId;
    const privKey = getPrivateKey();
    revokeAllSignatureUrls();

    let cancelled = false;
    if (
      !transferId ||
      !isUnlocked ||
      !privKey ||
      attestationsList.length === 0 ||
      Object.keys(signatureEnvelopes).length === 0
    ) {
      void Promise.resolve().then(() => {
        if (!cancelled) {
          setDecryptedSignaturesByStep({});
          setSignatureDecryptError(null);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    async function decryptAllStamps(
      targetTransferId: string,
      senderPrivKey: Uint8Array<ArrayBuffer>,
    ) {
      const nextMap: Record<number, { blob: Blob; blobUrl: string }> = {};
      const createdInRun: string[] = [];
      try {
        for (let idx = 0; idx < attestationsList.length; idx++) {
          const env = attestationsList[idx]!;
          const stepNum = env.receipt.attestation_step ?? idx + 1;
          const sigSha = env.receipt.signature_sha256_hex;
          const sigEnv = signatureEnvelopes[String(stepNum)];
          if (!sigSha || !sigEnv) continue;

          let pngBytes: Uint8Array<ArrayBuffer> | null = null;
          try {
            pngBytes = await decryptAttestationSignature(
              decodeBase64Url(sigEnv.ephemeral_public_key),
              decodeBase64Url(sigEnv.encrypted_signature),
              senderPrivKey,
              targetTransferId,
              sigSha,
            );
            const blob = new Blob([pngBytes], { type: "image/png" });
            pngBytes.fill(0);
            pngBytes = null;

            if (cancelled) {
              return;
            }
            const blobUrl = URL.createObjectURL(blob);
            createdInRun.push(blobUrl);
            activeSignatureUrlsRef.current.add(blobUrl);
            nextMap[stepNum] = { blob, blobUrl };
          } finally {
            if (pngBytes) {
              pngBytes.fill(0);
            }
          }
        }

        if (cancelled) {
          for (const u of createdInRun) {
            URL.revokeObjectURL(u);
            activeSignatureUrlsRef.current.delete(u);
          }
          return;
        }
        setDecryptedSignaturesByStep(nextMap);
        setSignatureDecryptError(null);
      } catch {
        for (const u of createdInRun) {
          URL.revokeObjectURL(u);
          activeSignatureUrlsRef.current.delete(u);
        }
        if (!cancelled) {
          setDecryptedSignaturesByStep({});
          setSignatureDecryptError(
            "Unable to decrypt visual signature stamp with the active vault key.",
          );
        }
      }
    }

    void decryptAllStamps(transferId, privKey);

    return () => {
      cancelled = true;
      revokeAllSignatureUrls();
    };
  }, [
    selectedItemId,
    isUnlocked,
    getPrivateKey,
    attestationsList,
    signatureEnvelopes,
    revokeAllSignatureUrls,
  ]);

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
    if (!selectedItemId) {
      revokeAllSignatureUrls();
      void Promise.resolve().then(() => {
        setSettingsError(null);
        setSettingsStatus(null);
        setAttestationsList([]);
        setSignatureEnvelopes({});
        setDecryptedSignaturesByStep({});
        setSignatureDecryptError(null);
      });
      return;
    }

    let cancelled = false;
    async function load(targetId: string) {
      try {
        const res = await fetch(`/api/audit?transfer_id=${targetId}`);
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
        setSettingsError(null);
        setSettingsStatus(null);
        setIsEditingLabel(false);
        setConfirmBurn(false);
        setLabelError(null);
        setAttestationsList([]);
        setSignatureEnvelopes({});
        setDecryptedSignaturesByStep({});
        setSignatureDecryptError(null);
      }
    });
    void load(selectedItemId);
    if (selectedAttestationCount > 0) {
      void fetch(`/api/transfers/${selectedItemId}/attestation`, {
        cache: "no-store",
      })
        .then(async (res) => {
          if (!res.ok) return null;
          return (await res.json()) as {
            attestations?: SignedAttestationEnvelope[];
            signature_envelopes?: Record<
              string,
              { ephemeral_public_key: string; encrypted_signature: string }
            >;
          };
        })
        .then((data) => {
          if (!cancelled && data && Array.isArray(data.attestations)) {
            setAttestationsList(data.attestations);
            setSignatureEnvelopes(data.signature_envelopes ?? {});
          }
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
    };
  }, [selectedItemId, selectedAttestationCount, revokeAllSignatureUrls]);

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

  async function handleUpdateSettings(patch: {
    extendSeconds?: number;
    expiresAt?: string;
    maxDownloads?: number | null;
  }) {
    if (!item || isSavingSettings) return;
    setIsSavingSettings(true);
    setSettingsError(null);
    setSettingsStatus(null);
    try {
      const body: Record<string, unknown> = {};
      if (patch.extendSeconds !== undefined) {
        body.extend_seconds = patch.extendSeconds;
      }
      if (patch.expiresAt !== undefined) {
        body.expires_at = patch.expiresAt;
      }
      if (patch.maxDownloads !== undefined) {
        body.max_downloads = patch.maxDownloads;
      }

      const res = await fetch(`/api/transfers/${item.id}/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        expires_at?: string;
        burn_after_view?: boolean;
        max_downloads?: number | null;
        live_status?: DashboardTransferItem["liveStatus"];
      } | null;

      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? "Unable to update transfer settings.");
      }

      onTransferUpdated?.(item.id, {
        expiresAt: json.expires_at ?? item.expiresAt,
        burnAfterView: json.burn_after_view ?? item.burnAfterView,
        maxDownloads:
          json.max_downloads !== undefined
            ? json.max_downloads
            : item.maxDownloads,
        liveStatus: json.live_status ?? item.liveStatus,
      });
      setSettingsStatus("Transfer expiration and view settings updated.");
    } catch (error) {
      setSettingsError(
        error instanceof Error
          ? error.message
          : "Unable to update transfer settings.",
      );
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function handleDrawerBurn() {
    if (!item) {
      revokeAllSignatureUrls();
      void Promise.resolve().then(() => {
        setAttestationsList([]);
        setSignatureEnvelopes({});
        setDecryptedSignaturesByStep({});
        setSignatureDecryptError(null);
      });
      return;
    }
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
    isSavingSettings,
    settingsError,
    setSettingsError,
    settingsStatus,
    setSettingsStatus,
    handleUpdateSettings,
    decryptedAck,
    ackDecryptError,
    attestationsList,
    decryptedSignaturesByStep,
    signatureDecryptError,
    canRevoke,
    fetchTimeline,
    openLabelEditor,
    handleSaveLabel,
    handleClearLabel,
    handleDrawerBurn,
  };
}
