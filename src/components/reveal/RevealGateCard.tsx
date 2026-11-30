"use client";

import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Input,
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
            {isSplitKey
              ? "Email delivery with a 6-digit code"
              : "Private end-to-end delivery"}
          </Badge>
          <h1 className="mt-3 text-2xl font-semibold text-fg">
            {isSplitKey
              ? "Confirm your email to open."
              : "Someone sent you a private message or files."}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
            {isSplitKey
              ? "Confirm your email address below to get a 6-digit code and unlock your delivery right in your browser."
              : "Everything opens directly inside your browser. Nothing is downloaded or marked viewed until you click below."}
          </p>
        </div>

        {burnAfterView ? (
          <AlertBanner variant="warning" title="Deletes automatically after viewing">
            This delivery will permanently delete right after you open it.
          </AlertBanner>
        ) : maxDownloads !== null && downloadsRemaining !== null ? (
          <AlertBanner variant="info" title="Remaining opens">
            <span className="font-semibold text-fg">
              {downloadsRemaining} of {maxDownloads}
            </span>{" "}
            {downloadsRemaining === 1
              ? "open left before this delivery deletes automatically."
              : "opens left."}
          </AlertBanner>
        ) : null}

        {isSplitKey && (
          <div className="space-y-4 rounded-xl border border-border bg-surface-subtle p-5">
            <div className="space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Input
                    id="reveal-otp-email"
                    type="email"
                    label="Step 1 · Your email address"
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
                  loadingLabel="Sending code..."
                  disabled={!recipientEmail.trim() || isSendingOtp}
                  onClick={onRequestOtp}
                >
                  {otpRequested ? "Resend 6-digit code" : "Send 6-digit code"}
                </Button>
              </div>

              {isSendingOtp && (
                <ProgressBar
                  label="Sending your verification code..."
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
                label="Step 2 · Enter 6-digit code"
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
                      ? "Request a 6-digit verification code above before opening."
                      : `Incorrect code. ${otpError.attemptsRemaining} ${
                          otpError.attemptsRemaining === 1
                            ? "attempt"
                            : "attempts"
                        } remaining.`
                    : undefined
                }
              />
            </div>
          </div>
        )}

        {pinRequired && (
          <div className="space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-fg-secondary">
              <LockIcon className="h-3.5 w-3.5 text-accent" />
              <span>Access PIN required</span>
            </div>
            <Input
              id="reveal-pin-input"
              type="password"
              label="Enter access PIN"
              required
              autoComplete="off"
              monospace
              value={pinInput}
              onChange={(e) => onPinInputChange(e.target.value)}
              placeholder="Enter PIN shared by the sender"
              error={
                pinError
                  ? `Incorrect PIN. ${pinError.attemptsRemaining} ${
                      pinError.attemptsRemaining === 1 ? "attempt" : "attempts"
                    } left before this delivery deletes automatically.`
                  : undefined
              }
            />
          </div>
        )}

        <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-xs text-muted">
            Opens strictly inside your browser
          </span>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full sm:w-auto"
            disabled={
              (isSplitKey && !splitReadyToDecrypt) ||
              (pinRequired && pinInput.length === 0)
            }
            leftIcon={<UnlockIcon className="h-4 w-4" />}
          >
            Open &amp; view
          </Button>
        </div>

        <SecurityDetailsDisclosure
          title="How this is protected"
          summaryHint="Technical details"
          items={[
            { label: "Transfer ID", value: transferId, mono: true },
            {
              label: "Encryption",
              value: isSplitKey
                ? "End-to-end AES-256-GCM split-key (URL fragment + email code)"
                : "End-to-end AES-256-GCM via private URL #fragment key",
            },
          ]}
        />
      </form>
    </Card>
  );
}
