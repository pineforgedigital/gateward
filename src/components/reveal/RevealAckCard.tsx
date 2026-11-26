"use client";

import { useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Textarea,
} from "@/components/ui";
import {
  decodeBase64Url,
  encodeBase64Url,
  encryptRecipientAck,
  RECIPIENT_ACK_MAX_CHARS,
} from "@/lib/crypto";

export interface RevealAckConfig {
  senderPublicKey: string;
  ackToken: string;
  alreadySubmitted: boolean;
}

interface RevealAckCardProps {
  transferId: string;
  ackConfig: RevealAckConfig;
}

export function RevealAckCard({ transferId, ackConfig }: RevealAckCardProps) {
  const [ackMessage, setAckMessage] = useState("");
  const [isSendingAck, setIsSendingAck] = useState(false);
  const [ackStatus, setAckStatus] = useState<"idle" | "sent" | "error">(
    ackConfig.alreadySubmitted ? "sent" : "idle",
  );
  const [ackError, setAckError] = useState<string | null>(null);

  async function handleSubmitAck(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isSendingAck || ackStatus === "sent") return;
    const trimmed = ackMessage.trim();
    if (!trimmed) return;

    setIsSendingAck(true);
    setAckError(null);
    try {
      const encrypted = await encryptRecipientAck(
        trimmed,
        decodeBase64Url(ackConfig.senderPublicKey),
        transferId,
      );
      const res = await fetch(`/api/transfers/${transferId}/ack`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ack_token: ackConfig.ackToken,
          ephemeral_public_key: encodeBase64Url(encrypted.ephemeralPublicKey),
          encrypted_ack: encodeBase64Url(encrypted.encryptedAck),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Unable to send confirmation note.");
      }
      setAckMessage("");
      setAckStatus("sent");
    } catch (error) {
      setAckStatus("error");
      setAckError(
        error instanceof Error
          ? error.message
          : "Failed to encrypt or send confirmation note.",
      );
    } finally {
      setIsSendingAck(false);
    }
  }

  if (ackConfig.alreadySubmitted || ackStatus === "sent") {
    return (
      <AlertBanner
        variant="success"
        title="Private confirmation note sent"
        className="mt-6"
      >
        Your reply note was encrypted in your browser and delivered privately to
        the sender.
      </AlertBanner>
    );
  }

  return (
    <Card variant="subtle" padding="md" className="mt-6">
      <form onSubmit={(e) => void handleSubmitAck(e)} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge variant="neutral" size="sm">
            Optional private reply
          </Badge>
          <span className="font-mono text-[11px] text-muted">
            {ackMessage.trim().length}/{RECIPIENT_ACK_MAX_CHARS}
          </span>
        </div>

        <Textarea
          id="reveal-ack-note"
          label="Send a private confirmation note"
          hint="Encrypted in your browser so only the sender can read it."
          rows={2}
          maxLength={RECIPIENT_ACK_MAX_CHARS}
          disabled={isSendingAck}
          value={ackMessage}
          onChange={(e) => setAckMessage(e.target.value)}
          placeholder="Received cleanly — thank you."
        />

        {ackError && <AlertBanner variant="danger">{ackError}</AlertBanner>}

        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={isSendingAck}
            loadingLabel="Encrypting..."
            disabled={isSendingAck || !ackMessage.trim()}
          >
            Send private note
          </Button>
        </div>
      </form>
    </Card>
  );
}
