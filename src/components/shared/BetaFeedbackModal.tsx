"use client";

import { BetaFeedbackForm } from "@/components/shared/BetaFeedbackForm";
import { Modal } from "@/components/ui";

export interface BetaFeedbackModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly defaultEmail?: string;
  readonly pagePath?: string | null;
}

export function BetaFeedbackModal({
  isOpen,
  onClose,
  defaultEmail = "",
  pagePath = null,
}: BetaFeedbackModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      eyebrow="Free Open Beta"
      title="Share beta feedback"
      description="Report a bug, suggest a feature, or tell us what felt confusing."
      size="lg"
    >
      <BetaFeedbackForm
        defaultEmail={defaultEmail}
        pagePath={pagePath}
        onDone={onClose}
        doneLabel="Close"
      />
    </Modal>
  );
}
