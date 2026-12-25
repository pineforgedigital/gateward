"use client";

import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { Badge, Button, Card, CheckCircleIcon } from "@/components/ui";
import { formatRecipientMessage } from "@/lib/i18n/recipient";

interface PublicDropboxDeliveredCardProps {
  dropboxTitle: string;
  deliveredTransferId: string;
  isQuorum: boolean;
  quorumThreshold?: number | null;
  recipientsCount?: number;
  lastDeliveredSlotLabel: string | null;
  hasChecklist: boolean;
  canSendMore?: boolean;
  onReset: () => void;
}

export function PublicDropboxDeliveredCard({
  dropboxTitle,
  deliveredTransferId,
  isQuorum,
  quorumThreshold,
  recipientsCount,
  lastDeliveredSlotLabel,
  hasChecklist,
  canSendMore = true,
  onReset,
}: PublicDropboxDeliveredCardProps) {
  const { t } = useRecipientLocale();
  const d = t.dropbox;

  return (
    <Card padding="lg" className="border-t-2 border-t-success gw-shadow-hero">
      <div className="flex items-center gap-2">
        <Badge variant="success" size="sm" dot>
          {isQuorum
            ? formatRecipientMessage(d.deliveredQuorumBadge, {
                threshold: quorumThreshold ?? "?",
                count: recipientsCount ?? "?",
              })
            : d.deliveredBadge}
        </Badge>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-success/20 bg-success-soft text-success-fg">
          <CheckCircleIcon className="h-5 w-5" />
        </span>
        <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">
          {d.deliveredHeading}
        </h1>
      </div>
      <p className="mt-2.5 text-sm leading-relaxed text-fg-secondary">
        {isQuorum ? d.deliveredBodyQuorum : d.deliveredBodyStandard}
      </p>

      <dl className="mt-6 grid gap-3 rounded-xl border border-border bg-canvas p-4 text-xs sm:grid-cols-2">
        <div>
          <dt className="font-medium text-muted">{d.deliveredRequestLabel}</dt>
          <dd className="mt-1 font-medium text-fg">{dropboxTitle}</dd>
        </div>
        <div>
          <dt className="font-medium text-muted">{d.deliveredRefLabel}</dt>
          <dd className="mt-1 font-mono break-all text-fg">
            {deliveredTransferId}
          </dd>
        </div>
        {lastDeliveredSlotLabel && (
          <div className="sm:col-span-2">
            <dt className="font-medium text-muted">{d.deliveredSlotLabel}</dt>
            <dd className="mt-1 font-medium text-fg">
              {formatRecipientMessage(d.deliveredSlotUploaded, {
                label: lastDeliveredSlotLabel,
              })}
            </dd>
          </div>
        )}
      </dl>

      {canSendMore && (
        <div className="mt-6 border-t border-border pt-5">
          <Button type="button" variant="secondary" size="md" onClick={onReset}>
            {hasChecklist ? d.returnToChecklist : d.sendAnotherFile}
          </Button>
        </div>
      )}
    </Card>
  );
}
