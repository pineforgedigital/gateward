"use client";

import { QrCodeSvg } from "@/components/shared/QrCodeSvg";
import { AlertBanner, Button, CopyButton, Modal } from "@/components/ui";

interface PhoneScanQrModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description: string;
  targetUrl: string;
  hasSecretFragment?: boolean;
}

export function PhoneScanQrModal({
  isOpen,
  onClose,
  title,
  description,
  targetUrl,
  hasSecretFragment = false,
}: PhoneScanQrModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      eyebrow="Phone transfer"
      title={title}
      description={description}
      size="sm"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CopyButton
            value={targetUrl}
            label="Copy link"
            copiedLabel="Copied"
            variant="secondary"
            size="sm"
            sensitive={hasSecretFragment}
            autoClearSeconds={hasSecretFragment ? 30 : 0}
          />
          <Button type="button" variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex justify-center">
          {targetUrl ? (
            <QrCodeSvg value={targetUrl} label={`QR code for ${title}`} />
          ) : null}
        </div>

        <AlertBanner variant="info">
          {hasSecretFragment
            ? "Generated locally in your browser. The encryption key inside # never leaves your device or touches external servers."
            : "Generated 100% locally as a pure SVG in your browser, with no QR tracking services or external requests."}
        </AlertBanner>
      </div>
    </Modal>
  );
}
