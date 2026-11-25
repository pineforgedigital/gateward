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
          <p className="font-mono text-xs tracking-widest text-warning-fg uppercase">
            Undo-Send Window Active
          </p>
          <h1 className="mt-1 text-xl font-semibold text-fg sm:text-2xl">
            {isDispatchingEmail
              ? "Dispatching encrypted notification..."
              : `Sending to ${pendingUndo.recipientEmail} in ${undoSecondsLeft}s`}
          </h1>
        </div>
        <Badge variant="warning" size="md">
          {pendingUndo.kind === "contact_drop"
            ? "X25519 Contact Drop"
            : "Two-Key Turn Email"}
        </Badge>
      </div>

      <p className="text-sm leading-relaxed text-fg-secondary">
        {pendingUndo.kind === "contact_drop"
          ? "Your encrypted payload is ready for delivery to your Verified Contact. Gateward will email a zero-key alert pointing to their inbox."
          : "Only KeyA (in the URL #fragment) leaves with the email. Gateward retains KeyB and requires a 6-digit recipient email code to unlock decryption."}
      </p>

      <ProgressBar
        label="Email Dispatch Countdown"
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
          loadingLabel="Cancelling..."
          disabled={isDispatchingEmail || isCancelling}
          onClick={onCancelAndBurn}
        >
          Cancel &amp; Burn Transfer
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
          {emailError ? "Retry Email Send" : "Send Now"}
        </Button>
      </CardFooter>
    </Card>
  );
}
