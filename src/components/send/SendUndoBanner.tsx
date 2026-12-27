"use client";

import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardFooter,
  ProgressBar,
} from "@/components/ui";
import {
  type PendingUndoSend,
  UNDO_SEND_SECONDS,
} from "@/components/send/types";

interface SendUndoBannerProps {
  pendingUndo: PendingUndoSend;
  undoSecondsLeft: number;
  isDispatchingEmail: boolean;
  isCancelling: boolean;
  emailError: string | null;
  onCancelAndBurn: () => void;
  onDispatchNow: () => void;
}

export function SendUndoBanner({
  pendingUndo,
  undoSecondsLeft,
  isDispatchingEmail,
  isCancelling,
  emailError,
  onCancelAndBurn,
  onDispatchNow,
}: SendUndoBannerProps) {
  return (
    <Card variant="warning" padding="lg" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
        <div>
          <p className="text-xs font-medium text-warning-fg">
            Ready to send
          </p>
          <h1 className="mt-1 font-display text-xl font-semibold tracking-tight tabular-nums text-fg sm:text-2xl">
            {isDispatchingEmail
              ? "Sending notification..."
              : `Sending to ${pendingUndo.recipientEmail} in ${undoSecondsLeft}s`}
          </h1>
        </div>
        <Badge variant="warning" size="md">
          {pendingUndo.kind === "contact_drop"
            ? "Verified contact"
            : "Email code required"}
        </Badge>
      </div>

      <p className="text-sm leading-relaxed text-fg-secondary">
        {pendingUndo.kind === "contact_drop"
          ? "Your encrypted delivery is ready for your verified contact. Gateward will notify them with a link to their inbox."
          : "Your recipient will get a link by email and confirm a 6-digit verification code before opening your files."}
      </p>

      <ProgressBar
        label="Sending countdown"
        detail={isDispatchingEmail ? "Sending..." : `${undoSecondsLeft}s remaining`}
        value={UNDO_SEND_SECONDS - undoSecondsLeft}
        max={UNDO_SEND_SECONDS}
        variant="warning"
        indeterminate={isDispatchingEmail}
      />

      {emailError && <AlertBanner variant="danger">{emailError}</AlertBanner>}

      <CardFooter>
        <Button
          type="button"
          variant="danger"
          size="md"
          loading={isCancelling}
          loadingLabel="Canceling..."
          disabled={isDispatchingEmail || isCancelling}
          onClick={onCancelAndBurn}
        >
          Cancel &amp; delete
        </Button>

        <Button
          type="button"
          variant="primary"
          size="md"
          loading={isDispatchingEmail}
          loadingLabel="Sending..."
          disabled={isDispatchingEmail || isCancelling}
          onClick={onDispatchNow}
        >
          {emailError ? "Retry email send" : "Send now"}
        </Button>
      </CardFooter>
    </Card>
  );
}
