"use client";

import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Input,
  KeyIcon,
  LockIcon,
  ProgressBar,
  UnlockIcon,
} from "@/components/ui";

interface RevealGateCardProps {
  transferId: string;
  isSplitKey: boolean;
  burnAfterView: boolean;
  maxDownloads: number | null;
  downloadsRemaining: number | null;
  pinRequired: boolean;
  recipientEmail: string;
  onRecipientEmailChange: (value: string) => void;
  isSendingOtp: boolean;
  otpRequested: boolean;
  otpNotice: string | null;
  onRequestOtp: () => void;
  otpInput: string;
  onOtpInputChange: (value: string) => void;
  otpError: {
    code: "OTP_REQUIRED" | "INVALID_OTP";
    attemptsRemaining: number;
  } | null;
  pinInput: string;
  onPinInputChange: (value: string) => void;
  pinError: { attemptsRemaining: number } | null;
  onReveal: () => void;
}

export function RevealGateCard({
  transferId,
  isSplitKey,
  burnAfterView,
  maxDownloads,
  downloadsRemaining,
  pinRequired,
  recipientEmail,
  onRecipientEmailChange,
  isSendingOtp,
  otpRequested,
  otpNotice,
  onRequestOtp,
  otpInput,
  onOtpInputChange,
  otpError,
  pinInput,
  onPinInputChange,
  pinError,
  onReveal,
}: RevealGateCardProps) {
  const splitReadyToDecrypt = /^\d{6}$/.test(otpInput.trim());

  return (
    <Card padding="lg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onReveal();
        }}
        className="space-y-6"
      >
        <div>
          <Badge variant="accent" size="sm" dot>
            {isSplitKey ? "Split-Key Verified Handoff" : "Zero-Knowledge Handoff"}
          </Badge>
          <h1 className="mt-3 text-2xl font-semibold text-fg">
            {isSplitKey
              ? "Verify your email to unlock decryption."
              : "You have an encrypted secret or file waiting."}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
            {isSplitKey
              ? "Your link contains only KeyA. Confirm your recipient email address with a 6-digit verification code so Gateward can release KeyB and decrypt locally in your browser."
              : "Decryption happens strictly inside your browser using the key from your link. Nothing is fetched until you click below."}
          </p>
        </div>

        {burnAfterView ? (
          <AlertBanner variant="warning" title="Burn After Viewing Enabled">
            This payload will permanently self-destruct immediately after you
            reveal it.
          </AlertBanner>
        ) : maxDownloads !== null && downloadsRemaining !== null ? (
          <AlertBanner variant="info" title="Download Budget">
            <span className="font-mono font-semibold text-fg">
              {downloadsRemaining} of {maxDownloads}
            </span>{" "}
            {downloadsRemaining === 1
              ? "reveal remaining before permanent auto-burn."
              : "reveals remaining."}
          </AlertBanner>
        ) : null}

        {isSplitKey && (
          <div className="space-y-4 rounded-md border border-border bg-surface-subtle p-5">
            <div className="space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Input
                    id="reveal-otp-email"
                    type="email"
                    label="Step 1 · Recipient Email Address"
                    value={recipientEmail}
                    onChange={(e) => onRecipientEmailChange(e.target.value)}
                    placeholder="Enter your email address"
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  loading={isSendingOtp}
                  loadingLabel="Sending Code..."
                  disabled={!recipientEmail.trim() || isSendingOtp}
                  onClick={onRequestOtp}
                >
                  {otpRequested ? "Resend 6-Digit Code" : "Send 6-Digit Code"}
                </Button>
              </div>

              {isSendingOtp && (
                <ProgressBar
                  label="Solving anti-abuse Proof-of-Work & sending verification email..."
                  detail="Web Worker"
                  indeterminate
                />
              )}

              {otpNotice && (
                <AlertBanner variant="success">{otpNotice}</AlertBanner>
              )}
            </div>

            <div className="border-t border-border pt-4">
              <Input
                id="reveal-otp-code"
                type="text"
                label="Step 2 · 6-Digit Verification Code"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                autoComplete="one-time-code"
                monospace
                value={otpInput}
                onChange={(e) => onOtpInputChange(e.target.value)}
                placeholder="123456"
                className="w-44 text-base tracking-[0.25em]"
                error={
                  otpError
                    ? otpError.code === "OTP_REQUIRED" ||
                      otpError.attemptsRemaining === 0
                      ? "Request a 6-digit verification code above before revealing."
                      : `Invalid verification code. ${otpError.attemptsRemaining} ${
                          otpError.attemptsRemaining === 1
                            ? "attempt"
                            : "attempts"
                        } remaining for this code.`
                    : undefined
                }
              />
            </div>
          </div>
        )}

        {pinRequired && (
          <div className="space-y-3 rounded-md border border-border bg-surface-subtle p-4">
            <div className="flex items-center gap-2 font-mono text-xs text-muted uppercase">
              <LockIcon className="h-3.5 w-3.5 text-accent" />
              <span>Additional Factor</span>
            </div>
            <Input
              id="reveal-pin-input"
              type="password"
              label="2FA PIN Required"
              required
              autoComplete="off"
              monospace
              value={pinInput}
              onChange={(e) => onPinInputChange(e.target.value)}
              placeholder="Enter sender-provided PIN"
              error={
                pinError
                  ? `Incorrect PIN. ${pinError.attemptsRemaining} ${
                      pinError.attemptsRemaining === 1 ? "attempt" : "attempts"
                    } remaining before this transfer auto-burns.`
                  : undefined
              }
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
          <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted">
            <KeyIcon className="h-3.5 w-3.5 text-accent" />
            <span>ID: {transferId}</span>
          </span>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={
              (isSplitKey && !splitReadyToDecrypt) ||
              (pinRequired && pinInput.length === 0)
            }
            leftIcon={<UnlockIcon className="h-4 w-4" />}
          >
            Reveal &amp; Decrypt
          </Button>
        </div>
      </form>
    </Card>
  );
}
