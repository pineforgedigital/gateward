"use client";

import Link from "next/link";
import type { ReceiptResourceItem } from "@/components/audit/types";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardHeader,
  CardTitle,
  DownloadIcon,
  EmptyState,
  FileCheckIcon,
} from "@/components/ui";

interface ReceiptsTabProps {
  receiptResources: readonly ReceiptResourceItem[];
  receiptBusyId: string | null;
  receiptError: string | null;
  onDismissReceiptError: () => void;
  onDownloadReceipt: (item: ReceiptResourceItem) => void;
}

export function ReceiptsTab({
  receiptResources,
  receiptBusyId,
  receiptError,
  onDismissReceiptError,
  onDownloadReceipt,
}: ReceiptsTabProps) {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Signed Ed25519 Receipts</CardTitle>
            <p className="mt-1 text-xs text-muted">
              Download verifiable zero-knowledge JSON receipts for your transfers
              and exchange rooms, or verify any receipt file offline.
            </p>
          </div>
          <Link
            href="/verify"
            className={buttonStyles({ variant: "secondary", size: "sm" })}
          >
            Open Verification Lab
          </Link>
        </CardHeader>
      </Card>

      {receiptError && (
        <AlertBanner variant="danger" onDismiss={onDismissReceiptError}>
          {receiptError}
        </AlertBanner>
      )}

      {receiptResources.length === 0 ? (
        <EmptyState
          icon={<FileCheckIcon className="h-5 w-5" />}
          title="No transfers or rooms to issue receipts for"
          description="Send a transfer or create an exchange room to download its Ed25519 proof-of-delivery or burn receipt."
        />
      ) : (
        <Card padding="none">
          <div className="divide-y divide-border">
            {receiptResources.map((item) => (
              <div
                key={`${item.kind}-${item.id}`}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        item.kind === "room"
                          ? "info"
                          : item.kind === "attestation"
                            ? "warning"
                            : "accent"
                      }
                      size="sm"
                    >
                      {item.kind}
                    </Badge>
                    <span className="font-mono font-semibold text-fg">
                      {item.id}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-muted">
                    {item.subtitle} ·{" "}
                    {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={receiptBusyId === item.id}
                  onClick={() => onDownloadReceipt(item)}
                  leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                >
                  Download Receipt
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
