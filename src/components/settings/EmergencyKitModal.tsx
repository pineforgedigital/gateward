"use client";

import { useEffect } from "react";
import {
  AlertBanner,
  Button,
  CopyButton,
  DownloadIcon,
  Modal,
  ShieldIcon,
} from "@/components/ui";

export interface EmergencyKitData {
  readonly email: string;
  readonly keyVersion: number;
  readonly fingerprint: string;
  readonly recoveryKey: string;
  readonly generatedAtIso: string;
}

interface EmergencyKitModalProps {
  kit: EmergencyKitData | null;
  onClose: () => void;
}

export function EmergencyKitModal({ kit, onClose }: EmergencyKitModalProps) {
  useEffect(() => {
    function handleAfterPrint() {
      document.body.classList.remove("gw-printing-kit");
    }
    window.addEventListener("afterprint", handleAfterPrint);
    return () => {
      document.body.classList.remove("gw-printing-kit");
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, []);

  function handleDownloadTxt() {
    if (!kit) return;
    const contents = [
      "========================================================",
      "GATEWARD EMERGENCY KIT (ZERO-KNOWLEDGE RECOVERY KEY)",
      "========================================================",
      "",
      `Account Email:       ${kit.email}`,
      `Identity Key:        v${kit.keyVersion}`,
      `Key Fingerprint:     ${kit.fingerprint}`,
      `Generated At (UTC):  ${kit.generatedAtIso}`,
      "",
      `Recovery Key:        ${kit.recoveryKey}`,
      "",
      "IMPORTANT:",
      "- Store this Emergency Kit offline (e.g. printed paper or password manager).",
      "- Previous Recovery Keys for this account are now invalid.",
      "- Gateward never receives or stores your password or this Recovery Key.",
    ].join("\n");

    const blob = new Blob([contents], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "gateward-emergency-kit.txt";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  function handlePrint() {
    document.body.classList.add("gw-printing-kit");
    window.print();
    window.setTimeout(() => {
      document.body.classList.remove("gw-printing-kit");
    }, 1000);
  }

  return (
    <>
      <Modal
        isOpen={kit !== null}
        onClose={onClose}
        eyebrow="Zero-Knowledge Backup"
        title="Your new Gateward Emergency Kit"
        description="Save or print this kit offline. Your previous Recovery Key has been invalidated."
        size="lg"
        footer={
          <Button type="button" variant="primary" size="sm" onClick={onClose}>
            Done, I saved my Emergency Kit
          </Button>
        }
      >
        {kit && (
          <div className="space-y-4">
            <AlertBanner variant="warning">
              Keep this Recovery Key somewhere offline. Gateward cannot show it
              again after you close this window.
            </AlertBanner>

            <div className="space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
              <div className="grid gap-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="font-medium text-muted">Account</p>
                  <p className="mt-0.5 font-medium text-fg">{kit.email}</p>
                </div>
                <div>
                  <p className="font-medium text-muted">Active Identity Key</p>
                  <p className="mt-0.5 font-mono text-fg">
                    v{kit.keyVersion} · {kit.fingerprint.slice(0, 16)}...
                  </p>
                </div>
              </div>

              <div className="border-t border-border pt-3">
                <p className="text-xs font-medium text-muted">
                  256-bit Recovery Key
                </p>
                <p className="mt-1.5 rounded-lg border border-border bg-surface px-3 py-2.5 font-mono text-sm break-all text-accent select-all">
                  {kit.recoveryKey}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleDownloadTxt}
                leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
              >
                Download .txt
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handlePrint}
              >
                Print Emergency Kit
              </Button>
              <CopyButton
                value={kit.recoveryKey}
                label="Copy key"
                copiedLabel="Copied"
                sensitive
                autoClearSeconds={30}
                variant="secondary"
                size="sm"
              />
            </div>
          </div>
        )}
      </Modal>

      {kit && (
        <section
          aria-hidden="true"
          className="gw-print-only gw-print-sheet space-y-6 rounded-xl border border-border bg-surface p-8 text-fg"
        >
          <div className="flex items-center justify-between border-b border-border pb-4">
            <div className="flex items-center gap-2.5">
              <ShieldIcon className="h-6 w-6 text-accent" />
              <div>
                <h1 className="font-display text-lg font-semibold text-fg">
                  Gateward Emergency Kit
                </h1>
                <p className="text-xs text-muted">
                  Zero-knowledge encrypted vault recovery document
                </p>
              </div>
            </div>
            <span className="font-mono text-xs text-muted">
              {new Date(kit.generatedAtIso).toLocaleDateString()}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs font-medium text-muted">Account Email</dt>
              <dd className="mt-1 font-medium text-fg">{kit.email}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-muted">Identity Key</dt>
              <dd className="mt-1 font-mono text-fg">v{kit.keyVersion}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs font-medium text-muted">
                Public Key SHA-256 Fingerprint
              </dt>
              <dd className="mt-1 font-mono text-xs break-all text-fg-secondary">
                {kit.fingerprint}
              </dd>
            </div>
          </dl>

          <div className="rounded-xl border border-border bg-surface-subtle p-5">
            <p className="text-xs font-semibold text-fg">
              256-bit Recovery Key
            </p>
            <p className="mt-2 font-mono text-base font-semibold break-all text-fg">
              {kit.recoveryKey}
            </p>
          </div>

          <p className="text-xs leading-relaxed text-fg-secondary">
            Store this printed sheet in a secure location. Anyone with this
            Recovery Key and access to your account can reset your password and
            unlock your private workspace keys. Previous Recovery Keys for this
            account are invalid.
          </p>
        </section>
      )}
    </>
  );
}
