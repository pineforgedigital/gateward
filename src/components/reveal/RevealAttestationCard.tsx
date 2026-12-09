"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import {
  SignatureStampPad,
  type SignatureStampPadHandle,
} from "@/components/reveal/SignatureStampPad";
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
  decodeBase64Url,
  encodeBase64Url,
  encryptAttestationSignature,
} from "@/lib/crypto";
import { formatRecipientMessage } from "@/lib/i18n/recipient";
import {
  computeSignatureStampSha256Hex,
  renderAttestationReceiptPdf,
} from "@/lib/privacy/signature-stamp";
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
  readonly senderPublicKey?: string | null;
}

interface RevealAttestationCardProps {
  readonly transferId: string;
  readonly config: RevealAttestationConfig;
}

export function RevealAttestationCard({
  transferId,
  config,
}: RevealAttestationCardProps) {
  const { locale, t } = useRecipientLocale();
  const at = t.reveal.attestation;
  const padRef = useRef<SignatureStampPadHandle | null>(null);
  const localStampsByStepRef = useRef<Map<number, Blob>>(new Map());
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());

  const [confirmed, setConfirmed] = useState(false);
  const [signerLabel, setSignerLabel] = useState("");
  const [showSignaturePad, setShowSignaturePad] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isBuildingPdfStep, setIsBuildingPdfStep] = useState<number | null>(
    null,
  );
  const [attestations, setAttestations] = useState<
    readonly SignedAttestationEnvelope[]
  >(config.initialAttestations);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const stamps = localStampsByStepRef.current;
    const urls = activeDownloadUrlsRef.current;
    const cleanup = () => {
      stamps.clear();
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
      urls.clear();
    };
    window.addEventListener("pagehide", cleanup);
    return () => {
      window.removeEventListener("pagehide", cleanup);
      cleanup();
    };
  }, []);

  const requiredCount = Math.max(1, config.requiredCount);
  const completedCount = attestations.length;
  const quotaMet =
    config.alreadySubmitted || completedCount >= requiredCount;

  async function handleSubmitAttestation(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!confirmed || isSubmitting || quotaMet || !config.attestToken) return;

    setIsSubmitting(true);
    setErrorMsg(null);
    let pngBytes: Uint8Array<ArrayBuffer> | null = null;
    let localStampBlob: Blob | null = null;

    try {
      let signaturePayload:
        | {
            signature_sha256_hex: string;
            signature_mode: "drawn" | "typed";
            signature_ephemeral_public_key?: string;
            encrypted_signature?: string;
          }
        | undefined;

      if (showSignaturePad && padRef.current?.hasSignature()) {
        pngBytes = await padRef.current.exportPngBytes();
        if (pngBytes) {
          const sigMode = padRef.current.getMode();
          const sigSha = await computeSignatureStampSha256Hex(pngBytes);
          localStampBlob = new Blob([pngBytes], { type: "image/png" });

          if (config.senderPublicKey) {
            const encrypted = await encryptAttestationSignature(
              pngBytes,
              decodeBase64Url(config.senderPublicKey),
              transferId,
              sigSha,
            );
            signaturePayload = {
              signature_sha256_hex: sigSha,
              signature_mode: sigMode,
              signature_ephemeral_public_key: encodeBase64Url(
                encrypted.ephemeralPublicKey,
              ),
              encrypted_signature: encodeBase64Url(
                encrypted.encryptedSignature,
              ),
            };
          } else {
            // Graceful fallback to hash-only commitment when sender public key is absent
            signaturePayload = {
              signature_sha256_hex: sigSha,
              signature_mode: sigMode,
            };
          }
        }
      }

      const res = await fetch(`/api/transfers/${transferId}/attest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attest_token: config.attestToken,
          payload_sha256_hex: config.payloadSha256Hex,
          ...(signerLabel.trim() ? { signer_label: signerLabel.trim() } : {}),
          ...(signaturePayload ?? {}),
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

      if (localStampBlob) {
        const recordedStep =
          data.attestation.receipt.attestation_step ?? completedCount + 1;
        localStampsByStepRef.current.set(recordedStep, localStampBlob);
      }

      const nextList =
        Array.isArray(data.attestations) && data.attestations.length > 0
          ? data.attestations
          : [...attestations, data.attestation];
      setAttestations(nextList);
      setConfirmed(false);
      setSignerLabel("");
      padRef.current?.clear();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Failed to record cryptographic attestation.",
      );
    } finally {
      if (pngBytes) {
        pngBytes.fill(0);
      }
      setIsSubmitting(false);
    }
  }

  function triggerBlobDownload(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    activeDownloadUrlsRef.current.add(url);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      activeDownloadUrlsRef.current.delete(url);
    }, 5_000);
  }

  function handleDownloadReceipt(envelope: SignedAttestationEnvelope) {
    const stepNum = envelope.receipt.attestation_step ?? 1;
    const blob = new Blob([JSON.stringify(envelope, null, 2)], {
      type: "application/json",
    });
    triggerBlobDownload(
      blob,
      requiredCount > 1
        ? `gateward-attestation-${transferId}-step-${stepNum}.json`
        : `gateward-attestation-${transferId}.json`,
    );
  }

  async function handleDownloadPdfReceipt(envelope: SignedAttestationEnvelope) {
    const stepNum = envelope.receipt.attestation_step ?? 1;
    if (isBuildingPdfStep !== null) return;
    setIsBuildingPdfStep(stepNum);
    setErrorMsg(null);
    let pdfBytes: Uint8Array<ArrayBuffer> | null = null;
    try {
      const localStamp = localStampsByStepRef.current.get(stepNum) ?? null;
      pdfBytes = await renderAttestationReceiptPdf({
        envelope,
        signaturePngBlob: localStamp,
      });
      const pdfBlob = new Blob([pdfBytes], { type: "application/pdf" });
      triggerBlobDownload(
        pdfBlob,
        requiredCount > 1
          ? `gateward-attestation-${transferId}-step-${stepNum}.pdf`
          : `gateward-attestation-${transferId}.pdf`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to generate PDF attestation receipt.",
      );
    } finally {
      if (pdfBytes) {
        pdfBytes.fill(0);
      }
      setIsBuildingPdfStep(null);
    }
  }

  const latestEnvelope =
    attestations.length > 0 ? attestations[attestations.length - 1]! : null;

  return (
    <Card variant="subtle" padding="md" className="mt-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={quotaMet ? "accent" : "info"} size="sm">
            {requiredCount > 1
              ? formatRecipientMessage(at.multiSignerBadge, {
                  completed: completedCount,
                  required: requiredCount,
                })
              : quotaMet
                ? at.singleRecordedBadge
                : at.singleRequestedBadge}
          </Badge>
        </div>
        <span className="text-xs text-muted">{at.tamperProofNote}</span>
      </div>

      <SecurityDetailsDisclosure
        title={t.common.howProtected}
        summaryHint={t.common.verificationDetails}
        items={[
          {
            label: at.digestLabel,
            value: config.payloadSha256Hex,
            mono: true,
          },
          {
            label: at.formatLabel,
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
                      {formatRecipientMessage(at.stepLabel, {
                        step: stepNum,
                        total: requiredCount,
                      })}
                    </Badge>
                    <span className="font-medium text-fg">
                      {env.receipt.signer_label ?? at.unnamedRecipient}
                    </span>
                    {env.receipt.signature_sha256_hex && (
                      <Badge variant="accent" size="sm">
                        {env.receipt.signature_mode === "typed"
                          ? at.initialsStamp
                          : at.signatureStamp}
                      </Badge>
                    )}
                  </div>
                  <p className="font-mono text-[11px] text-muted">
                    {new Date(env.receipt.attested_at).toLocaleString(locale)}
                    {prevHash ? ` · prev ${prevHash.slice(0, 12)}…` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={isBuildingPdfStep === stepNum}
                    leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                    onClick={() => void handleDownloadPdfReceipt(env)}
                  >
                    {at.downloadPdf}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                    onClick={() => handleDownloadReceipt(env)}
                  >
                    {at.downloadJson}
                  </Button>
                </div>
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
              ? formatRecipientMessage(at.multiCompleteTitle, {
                  required: requiredCount,
                })
              : at.singleCompleteTitle
          }
          action={
            latestEnvelope ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={
                    isBuildingPdfStep ===
                    (latestEnvelope.receipt.attestation_step ?? 1)
                  }
                  leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                  onClick={() => void handleDownloadPdfReceipt(latestEnvelope)}
                >
                  {at.downloadPdf}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                  onClick={() => handleDownloadReceipt(latestEnvelope)}
                >
                  {at.downloadJson}
                </Button>
              </div>
            ) : undefined
          }
        >
          <span className="text-xs">{at.recordedSubtitle}</span>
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
            label={formatRecipientMessage(at.signerNameLabel, {
              next: completedCount + 1,
              total: requiredCount,
            })}
            maxLength={80}
            disabled={isSubmitting}
            value={signerLabel}
            onChange={(e) => setSignerLabel(e.target.value)}
            placeholder={at.signerNamePlaceholder}
          />

          <div className="space-y-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setShowSignaturePad((prev) => !prev)}
              className="cursor-pointer text-xs font-medium text-accent hover:underline"
            >
              {showSignaturePad ? at.hidePad : at.showPad}
            </button>
            {showSignaturePad && (
              <SignatureStampPad padRef={padRef} disabled={isSubmitting} />
            )}
          </div>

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
                ? formatRecipientMessage(at.submitMulti, {
                    next: completedCount + 1,
                    total: requiredCount,
                  })
                : at.submitSingle}
            </Button>
          </div>
        </form>
      ) : null}
    </Card>
  );
}
