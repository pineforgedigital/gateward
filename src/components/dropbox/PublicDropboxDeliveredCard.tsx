"use client";

import { Badge, Button, Card, CheckCircleIcon } from "@/components/ui";

interface PublicDropboxDeliveredCardProps {
  dropboxTitle: string;
  deliveredTransferId: string;
  isQuorum: boolean;
  quorumThreshold?: number | null;
  recipientsCount?: number;
  lastDeliveredSlotLabel: string | null;
  hasChecklist: boolean;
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
  onReset,
}: PublicDropboxDeliveredCardProps) {
  return (
    <Card variant="accent" padding="lg">
      <div className="flex items-center gap-2">
        <Badge variant="accent" size="sm" dot>
          {isQuorum
            ? `Team approval required (${quorumThreshold} of ${recipientsCount ?? "?"})`
            : "Uploaded privately"}
        </Badge>
      </div>
      <div className="mt-3 flex items-center gap-2.5">
        <CheckCircleIcon className="h-5 w-5 shrink-0 text-accent" />
        <h1 className="text-xl font-semibold text-fg sm:text-2xl">
          Files encrypted &amp; delivered
        </h1>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
        Your files were protected directly in your browser before upload. Only
        the authorized recipient{isQuorum ? "s (once approved)" : ""} can open
        them.
      </p>

      <dl className="mt-6 grid gap-3 rounded-xl border border-border bg-surface-subtle p-4 text-xs sm:grid-cols-2">
        <div>
          <dt className="font-medium text-muted">Upload request</dt>
          <dd className="mt-1 font-medium text-fg">{dropboxTitle}</dd>
        </div>
        <div>
          <dt className="font-medium text-muted">Delivery reference</dt>
          <dd className="mt-1 font-mono break-all text-fg">
            {deliveredTransferId}
          </dd>
        </div>
        {lastDeliveredSlotLabel && (
          <div className="sm:col-span-2">
            <dt className="font-medium text-muted">Checklist item</dt>
            <dd className="mt-1 font-medium text-fg">
              {lastDeliveredSlotLabel} (Uploaded)
            </dd>
          </div>
        )}
      </dl>

      <div className="mt-6 border-t border-border pt-5">
        <Button type="button" variant="secondary" size="md" onClick={onReset}>
          {hasChecklist ? "Return to document checklist" : "Send Another File"}
        </Button>
      </div>
    </Card>
  );
}
