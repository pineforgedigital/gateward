"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  DownloadIcon,
} from "@/components/ui";
import { renderAttestationReceiptPdf } from "@/lib/privacy/signature-stamp";
import type { SignedAttestationEnvelope } from "@/lib/receipts/verify";
import type { DashboardTransferItem } from "@/lib/transfers/status";

interface TransferVerificationSectionsProps {
  item: DashboardTransferItem;
  attestationsList: readonly SignedAttestationEnvelope[];
  decryptedSignaturesByStep?: Readonly<
    Record<number, { blob: Blob; blobUrl: string }>
  >;
  signatureDecryptError?: string | null;
  isUnlocked: boolean;
  canUnlockVault: boolean;
  ackDecryptError: string | null;
  decryptedAck: { transferId: string; message: string } | null;
  onOpenUnlockModal: () => void;
}

export function TransferVerificationSections({
  item,
  attestationsList,
  decryptedSignaturesByStep = {},
  signatureDecryptError = null,
  isUnlocked,
  canUnlockVault,
  ackDecryptError,
  decryptedAck,
  onOpenUnlockModal,
}: TransferVerificationSectionsProps) {
  const activePdfUrlsRef = useRef<Set<string>>(new Set());
  const [buildingPdfStep, setBuildingPdfStep] = useState<number | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    const urls = activePdfUrlsRef.current;
    const revokeAll = () => {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
      urls.clear();
    };
    window.addEventListener("pagehide", revokeAll);
    return () => {
      window.removeEventListener("pagehide", revokeAll);
      revokeAll();
    };
  }, []);

  async function handleDownloadPdfReceipt(
    envelope: SignedAttestationEnvelope,
    stepNum: number,
  ) {
    if (buildingPdfStep !== null) return;
    setBuildingPdfStep(stepNum);
    setPdfError(null);
    let pdfBytes: Uint8Array<ArrayBuffer> | null = null;
    try {
      const decryptedSig = decryptedSignaturesByStep[stepNum] ?? null;
      pdfBytes = await renderAttestationReceiptPdf({
        envelope,
        signaturePngBlob: decryptedSig?.blob ?? null,
      });
      const blob = new Blob([pdfBytes], { type: "application/pdf" });
      pdfBytes.fill(0);
      pdfBytes = null;

      const url = URL.createObjectURL(blob);
      activePdfUrlsRef.current.add(url);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download =
        attestationsList.length > 1
          ? `gateward-attestation-${item.id}-step-${stepNum}.pdf`
          : `gateward-attestation-${item.id}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
        activePdfUrlsRef.current.delete(url);
      }, 5_000);
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : "Unable to generate PDF verification receipt.",
      );
    } finally {
      if (pdfBytes) {
        pdfBytes.fill(0);
      }
      setBuildingPdfStep(null);
    }
  }

  return (
    <>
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
              {signatureDecryptError && (
                <AlertBanner variant="danger">
                  {signatureDecryptError}
                </AlertBanner>
              )}
              {pdfError && <AlertBanner variant="danger">{pdfError}</AlertBanner>}
              <ol className="space-y-2">
                {attestationsList.map((att, idx) => {
                  const stepNum = att.receipt.attestation_step ?? idx + 1;
                  const prevHash = att.receipt.previous_attestation_hash;
                  const sigSha = att.receipt.signature_sha256_hex;
                  const decryptedSig = decryptedSignaturesByStep[stepNum];
                  return (
                    <li
                      key={`${stepNum}-${att.signature.slice(0, 12)}`}
                      className="space-y-2 rounded border border-border bg-surface px-3 py-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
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
                            {sigSha && (
                              <Badge variant="accent" size="sm">
                                {att.receipt.signature_mode === "typed"
                                  ? "Initials stamp"
                                  : "Signature stamp"}
                              </Badge>
                            )}
                          </div>
                          <p className="font-mono text-[11px] text-muted">
                            {new Date(att.receipt.attested_at).toLocaleString()}
                            {prevHash ? ` · prev ${prevHash.slice(0, 12)}…` : ""}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={buildingPdfStep === stepNum}
                            onClick={() =>
                              void handleDownloadPdfReceipt(att, stepNum)
                            }
                          >
                            <DownloadIcon className="h-3.5 w-3.5" />
                            <span>PDF Receipt</span>
                          </Button>
                          <a
                            href={`/api/transfers/${item.id}/attestation?step=${stepNum}&download=1`}
                            download={
                              attestationsList.length > 1
                                ? `gateward-attestation-${item.id}-step-${stepNum}.json`
                                : `gateward-attestation-${item.id}.json`
                            }
                            className={buttonStyles({
                              variant: "outline",
                              size: "sm",
                            })}
                          >
                            <DownloadIcon className="h-3.5 w-3.5" />
                            <span>JSON</span>
                          </a>
                        </div>
                      </div>

                      {sigSha && (
                        <div className="rounded border border-border bg-surface-subtle p-2.5">
                          {decryptedSig ? (
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-fg">
                                  Verified visual signature stamp
                                </span>
                                <Badge variant="accent" size="sm">
                                  SHA-256 verified
                                </Badge>
                              </div>
                              {/* eslint-disable-next-line @next/next/no-img-element -- Renders memory-backed Blob URL decrypted in sender RAM */}
                              <img
                                src={decryptedSig.blobUrl}
                                alt={`Signature stamp for step ${stepNum}`}
                                className="max-h-20 rounded border border-border bg-white object-contain p-1"
                              />
                              <p className="font-mono text-[10px] break-all text-muted">
                                sig_sha256: {sigSha}
                              </p>
                            </div>
                          ) : !isUnlocked ? (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-[11px] text-fg-secondary">
                                Encrypted signature stamp attached. Unlock Vault
                                to inspect.
                              </p>
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={!canUnlockVault}
                                onClick={onOpenUnlockModal}
                              >
                                Unlock Vault
                              </Button>
                            </div>
                          ) : (
                            <p className="font-mono text-[11px] break-all text-muted">
                              Signature stamp commitment: {sigSha}
                            </p>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : item.attestation ? (
            <div className="mt-3 space-y-2 text-xs">
              <p className="font-mono text-[11px] break-all text-fg-secondary">
                SHA-256:{" "}
                <span className="text-fg">
                  {item.attestation.payloadSha256Hex}
                </span>
              </p>
              {item.attestation.signerLabel && (
                <p className="text-fg-secondary">
                  Signer:{" "}
                  <span className="font-medium text-fg">
                    {item.attestation.signerLabel}
                  </span>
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
                Encrypted recipient confirmation note received. Unlock Vault to
                decrypt.
              </p>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!canUnlockVault}
                onClick={onOpenUnlockModal}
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
    </>
  );
}
