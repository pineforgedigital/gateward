"use client";

import type { DeliveredChecklistItem } from "@/components/dropbox/usePublicDropboxUpload";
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
  deliveredItems?: readonly DeliveredChecklistItem[];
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
  deliveredItems = [],
  hasChecklist,
  canSendMore = true,
  onReset,
}: PublicDropboxDeliveredCardProps) {
  const { t } = useRecipientLocale();
  const d = t.dropbox;
  const isMulti = deliveredItems.length > 1;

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
          {isMulti
            ? `${deliveredItems.length} documents encrypted & delivered`
            : d.deliveredHeading}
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
        {!isMulti && (
          <div>
            <dt className="font-medium text-muted">{d.deliveredRefLabel}</dt>
            <dd className="mt-1 font-mono break-all text-fg">
              {deliveredTransferId}
            </dd>
          </div>
        )}
        {!isMulti && lastDeliveredSlotLabel && (
          <div className="sm:col-span-2">
            <dt className="font-medium text-muted">{d.deliveredSlotLabel}</dt>
            <dd className="mt-1 font-medium text-fg">
              {formatRecipientMessage(d.deliveredSlotUploaded, {
                label: lastDeliveredSlotLabel,
              })}
            </dd>
          </div>
        )}
        {isMulti && (
          <div className="sm:col-span-2 space-y-1.5">
            <dt className="font-medium text-muted">Delivered documents</dt>
            <dd>
              <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                {deliveredItems.map((item) => (
                  <li
                    key={item.transferId}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <span className="font-medium text-fg">
                      {item.slotLabel ?? "Uploaded files"}
                    </span>
                    <span className="font-mono text-[11px] text-muted">
                      {item.transferId}
                    </span>
                  </li>
                ))}
              </ul>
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
