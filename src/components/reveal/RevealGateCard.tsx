"use client";

import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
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
import { formatRecipientMessage } from "@/lib/i18n/recipient";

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
  otpNotice: { variant: "success" | "danger"; text: string } | null;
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
  const { t } = useRecipientLocale();
  const g = t.reveal.gate;
  const splitReadyToDecrypt = /^\d{6}$/.test(otpInput.trim());

  return (
    <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onReveal();
        }}
        className="space-y-6"
      >
        <div>
          <Badge variant="accent" size="sm" dot>
            {isSplitKey ? g.splitKeyBadge : g.privateDeliveryBadge}
          </Badge>
          <h1 className="mt-3 font-display text-2xl font-semibold tracking-[-0.025em] text-fg">
            {isSplitKey ? g.splitKeyHeading : g.privateDeliveryHeading}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
            {isSplitKey ? g.splitKeySubtitle : g.privateDeliverySubtitle}
          </p>
        </div>

        {burnAfterView ? (
          <AlertBanner variant="warning" title={g.burnAfterViewTitle}>
            {g.burnAfterViewBody}
          </AlertBanner>
        ) : maxDownloads !== null && downloadsRemaining !== null ? (
          <AlertBanner variant="info" title={g.remainingOpensTitle}>
            <span className="font-semibold text-fg">
              {downloadsRemaining} / {maxDownloads}
            </span>{" "}
            {downloadsRemaining === 1
              ? g.remainingOpensSingle
              : g.remainingOpensPlural}
          </AlertBanner>
        ) : null}

        {isSplitKey && (
          <div className="space-y-4 rounded-xl border border-border bg-canvas p-5">
            <div className="space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Input
                    id="reveal-otp-email"
                    type="email"
                    label={g.emailLabel}
                    value={recipientEmail}
                    onChange={(e) => onRecipientEmailChange(e.target.value)}
                    placeholder={g.emailPlaceholder}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  loading={isSendingOtp}
                  loadingLabel={g.sendingCodeLabel}
                  disabled={!recipientEmail.trim() || isSendingOtp}
                  onClick={onRequestOtp}
                >
                  {otpRequested ? g.resendCode : g.sendCode}
                </Button>
              </div>

              {isSendingOtp && (
                <ProgressBar
                  label={g.sendingCodeProgress}
                  live="polite"
                  indeterminate
                />
              )}

              {otpNotice && (
                <AlertBanner variant={otpNotice.variant}>
                  {otpNotice.text}
                </AlertBanner>
              )}
            </div>

            <div className="border-t border-border pt-4">
              <Input
                id="reveal-otp-code"
                type="text"
                label={g.otpCodeLabel}
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                autoComplete="one-time-code"
                monospace
                value={otpInput}
                onChange={(e) =>
                  onOtpInputChange(
                    e.target.value.replace(/\D/g, "").slice(0, 6),
                  )
                }
                placeholder={g.otpCodePlaceholder}
                wrapperClassName="w-44"
                className="text-base tracking-[0.25em]"
                error={
                  otpError
                    ? otpError.code === "OTP_REQUIRED" ||
                      otpError.attemptsRemaining === 0
                      ? g.otpRequiredError
                      : formatRecipientMessage(
                          otpError.attemptsRemaining === 1
                            ? g.otpInvalidSingle
                            : g.otpInvalidPlural,
                          { count: otpError.attemptsRemaining },
                        )
                    : undefined
                }
              />
            </div>
          </div>
        )}

        {pinRequired && (
          <div className="space-y-3 rounded-xl border border-border bg-canvas p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-fg-secondary">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-accent/15 bg-accent-soft text-accent">
                <LockIcon className="h-3.5 w-3.5" />
              </span>
              <span>{g.pinRequiredHeading}</span>
            </div>
            <Input
              id="reveal-pin-input"
              type="password"
              label={g.pinLabel}
              required
              autoComplete="off"
              monospace
              value={pinInput}
              onChange={(e) => onPinInputChange(e.target.value)}
              placeholder={g.pinPlaceholder}
              error={
                pinError
                  ? formatRecipientMessage(
                      pinError.attemptsRemaining === 1
                        ? g.pinErrorSingle
                        : g.pinErrorPlural,
                      { count: pinError.attemptsRemaining },
                    )
                  : undefined
              }
            />
          </div>
        )}

        <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-xs text-muted">{g.opensInBrowserNote}</span>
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
            {t.common.openAndView}
          </Button>
        </div>

        <SecurityDetailsDisclosure
          title={t.common.howProtected}
          summaryHint={t.common.technicalDetails}
          items={[
            { label: t.common.transferId, value: transferId, mono: true },
            {
              label: t.common.encryption,
              value: isSplitKey ? g.encryptionSplitKey : g.encryptionMagicLink,
            },
          ]}
        />
      </form>
    </Card>
  );
}
