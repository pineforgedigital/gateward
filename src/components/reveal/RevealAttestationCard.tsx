"use client";

import { useState, type FormEvent } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Checkbox,
  DownloadIcon,
  Input,
} from "@/components/ui";
import {
  STANDARD_ATTESTATION_STATEMENT,
  type SignedAttestationEnvelope,
} from "@/lib/receipts/verify";

export interface RevealAttestationConfig {
  readonly attestToken: string;
  readonly payloadSha256Hex: string;
  readonly alreadySubmitted: boolean;
}

interface RevealAttestationCardProps {
  readonly transferId: string;
  readonly config: RevealAttestationConfig;
}

export function RevealAttestationCard({
  transferId,
  config,
}: RevealAttestationCardProps) {
  const [confirmed, setConfirmed] = useState(false);
  const [signerLabel, setSignerLabel] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [signedEnvelope, setSignedEnvelope] =
    useState<SignedAttestationEnvelope | null>(null);
  const [submitted, setSubmitted] = useState(config.alreadySubmitted);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmitAttestation(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!confirmed || isSubmitting || submitted) return;

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/transfers/${transferId}/attest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attest_token: config.attestToken,
          payload_sha256_hex: config.payloadSha256Hex,
          ...(signerLabel.trim() ? { signer_label: signerLabel.trim() } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        attestation?: SignedAttestationEnvelope;
      } | null;

      if (!res.ok || !data?.attestation) {
        throw new Error(
          data?.error ?? "Unable to record cryptographic attestation.",
        );
      }

      setSignedEnvelope(data.attestation);
      setSubmitted(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Failed to record cryptographic attestation.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleDownloadReceipt() {
    if (!signedEnvelope) return;
    const blob = new Blob([JSON.stringify(signedEnvelope, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `gateward-attestation-${transferId}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  if (submitted) {
    return (
      <AlertBanner
        variant="success"
        title="Cryptographic Attestation Recorded (Ed25519)"
        className="mt-6"
        action={
          signedEnvelope ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
              onClick={handleDownloadReceipt}
            >
              Download Attestation JSON
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-1 text-xs">
          <p>
            Verified payload SHA-256:{" "}
            <span className="font-mono text-fg">
              {signedEnvelope?.receipt.payload_sha256_hex ??
                config.payloadSha256Hex}
            </span>
          </p>
          {signedEnvelope?.receipt.signer_label && (
            <p>
              Attested by:{" "}
              <span className="font-medium text-fg">
                {signedEnvelope.receipt.signer_label}
              </span>
            </p>
          )}
        </div>
      </AlertBanner>
    );
  }

  return (
    <Card variant="subtle" padding="md" className="mt-6">
      <form
        onSubmit={(e) => void handleSubmitAttestation(e)}
        className="space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge variant="info" size="sm">
            Sender Requested · Ed25519 Attestation
          </Badge>
          <span className="font-mono text-[11px] text-muted">
            gateward-attestation-v1
          </span>
        </div>

        <div className="rounded-md border border-border bg-elevated px-3 py-2 font-mono text-[11px] text-fg-secondary break-all">
          <span className="text-muted">Local Decrypted SHA-256: </span>
          <span className="text-fg">{config.payloadSha256Hex}</span>
        </div>

        <Checkbox
          label={STANDARD_ATTESTATION_STATEMENT}
          checked={confirmed}
          disabled={isSubmitting}
          onChange={(e) => setConfirmed(e.target.checked)}
        />

        <Input
          id="attest-signer-label"
          label="Your Name or Role (Optional)"
          maxLength={80}
          disabled={isSubmitting}
          value={signerLabel}
          onChange={(e) => setSignerLabel(e.target.value)}
          placeholder="e.g., Jane Doe, Managing Partner"
        />

        {errorMsg && <AlertBanner variant="danger">{errorMsg}</AlertBanner>}

        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={isSubmitting}
            disabled={!confirmed}
          >
            Sign &amp; Record Attestation
          </Button>
        </div>
      </form>
    </Card>
  );
}
