"use client";

import { useState, type FormEvent } from "react";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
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
  readonly attestToken: string | null;
  readonly payloadSha256Hex: string;
  readonly alreadySubmitted: boolean;
  readonly requiredCount: number;
  readonly initialAttestations: readonly SignedAttestationEnvelope[];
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
  const [attestations, setAttestations] = useState<
    readonly SignedAttestationEnvelope[]
  >(config.initialAttestations);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const requiredCount = Math.max(1, config.requiredCount);
  const completedCount = attestations.length;
  const quotaMet =
    config.alreadySubmitted || completedCount >= requiredCount;

  async function handleSubmitAttestation(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!confirmed || isSubmitting || quotaMet || !config.attestToken) return;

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
        attestations?: SignedAttestationEnvelope[];
      } | null;

      if (!res.ok || !data?.attestation) {
        throw new Error(
          data?.error ?? "Unable to record cryptographic attestation.",
        );
      }

      const nextList =
        Array.isArray(data.attestations) && data.attestations.length > 0
          ? data.attestations
          : [...attestations, data.attestation];
      setAttestations(nextList);
      setConfirmed(false);
      setSignerLabel("");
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

  function handleDownloadReceipt(envelope: SignedAttestationEnvelope) {
    const stepNum = envelope.receipt.attestation_step ?? 1;
    const blob = new Blob([JSON.stringify(envelope, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download =
      requiredCount > 1
        ? `gateward-attestation-${transferId}-step-${stepNum}.json`
        : `gateward-attestation-${transferId}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  const latestEnvelope =
    attestations.length > 0 ? attestations[attestations.length - 1]! : null;

  return (
    <Card variant="subtle" padding="md" className="mt-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={quotaMet ? "accent" : "info"} size="sm">
            {requiredCount > 1
              ? `Signed delivery confirmation (${completedCount} of ${requiredCount} signed)`
              : quotaMet
                ? "Signed delivery confirmation recorded"
                : "Signed delivery confirmation requested"}
          </Badge>
        </div>
        <span className="text-xs text-muted">
          Tamper-proof confirmation
        </span>
      </div>

      <SecurityDetailsDisclosure
        title="How this is protected"
        summaryHint="Verification details"
        items={[
          {
            label: "File digest (SHA-256)",
            value: config.payloadSha256Hex,
            mono: true,
          },
          {
            label: "Certificate format",
            value: "gateward-attestation-v1 (Ed25519)",
            mono: true,
          },
        ]}
      />

      {attestations.length > 0 && (
        <ol className="space-y-2">
          {attestations.map((env, index) => {
            const stepNum = env.receipt.attestation_step ?? index + 1;
            const prevHash = env.receipt.previous_attestation_hash;
            return (
              <li
                key={`${stepNum}-${env.signature.slice(0, 12)}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-elevated px-3 py-2.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="neutral" size="sm">
                      Step {stepNum} of {requiredCount}
                    </Badge>
                    <span className="font-medium text-fg">
                      {env.receipt.signer_label ?? "Unnamed recipient"}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-muted">
                    {new Date(env.receipt.attested_at).toLocaleString()}
                    {prevHash ? ` · prev ${prevHash.slice(0, 12)}…` : ""}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                  onClick={() => handleDownloadReceipt(env)}
                >
                  Download JSON
                </Button>
              </li>
            );
          })}
        </ol>
      )}

      {quotaMet ? (
        <AlertBanner
          variant="success"
          title={
            requiredCount > 1
              ? `All ${requiredCount} delivery confirmations recorded`
              : "Signed delivery confirmation recorded"
          }
          action={
            latestEnvelope ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                onClick={() => handleDownloadReceipt(latestEnvelope)}
              >
                Download confirmation
              </Button>
            ) : undefined
          }
        >
          <span className="text-xs">
            Timestamped confirmation recorded against the unlocked files.
          </span>
        </AlertBanner>
      ) : config.attestToken ? (
        <form
          onSubmit={(e) => void handleSubmitAttestation(e)}
          className="space-y-3 border-t border-border pt-3"
        >
          <Checkbox
            label={STANDARD_ATTESTATION_STATEMENT}
            checked={confirmed}
            disabled={isSubmitting}
            onChange={(e) => setConfirmed(e.target.checked)}
          />

          <Input
            id="attest-signer-label"
            label={`Signer ${completedCount + 1} of ${requiredCount} name or role (optional)`}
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
              {requiredCount > 1
                ? `Sign confirmation ${completedCount + 1} of ${requiredCount}`
                : "Sign & Record Attestation"}
            </Button>
          </div>
        </form>
      ) : null}
    </Card>
  );
}
