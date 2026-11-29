"use client";

import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  DownloadIcon,
} from "@/components/ui";
import type { SignedAttestationEnvelope } from "@/lib/receipts/verify";
import type { DashboardTransferItem } from "@/lib/transfers/status";

interface TransferVerificationSectionsProps {
  item: DashboardTransferItem;
  attestationsList: readonly SignedAttestationEnvelope[];
  isUnlocked: boolean;
  canUnlockVault: boolean;
  ackDecryptError: string | null;
  decryptedAck: { transferId: string; message: string } | null;
  onOpenUnlockModal: () => void;
}

export function TransferVerificationSections({
  item,
  attestationsList,
  isUnlocked,
  canUnlockVault,
  ackDecryptError,
  decryptedAck,
  onOpenUnlockModal,
}: TransferVerificationSectionsProps) {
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
                        className={buttonStyles({
                          variant: "secondary",
                          size: "sm",
                        })}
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
