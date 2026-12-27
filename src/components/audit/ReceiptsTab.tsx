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
            <CardTitle>Signed Sign-Off Receipts</CardTitle>
            <p className="mt-1 text-xs text-muted">
              Download verifiable delivery and deletion receipts for your links
              and Client Rooms, or verify any receipt file offline.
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
          title="No links or Client Rooms to issue receipts for"
          description="Send a link or create a Client Room to download its signed delivery or deletion receipt."
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <div className="divide-y divide-border">
            {receiptResources.map((item) => (
              <div
                key={`${item.kind}-${item.id}`}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs transition-colors hover:bg-canvas/70"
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
                      {item.kind === "room"
                        ? "Client Room"
                        : item.kind === "attestation"
                          ? "Sign-Off Receipt"
                          : "Transfer"}
                    </Badge>
                    <span className="font-mono font-semibold break-all text-fg">
                      {item.id}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    {item.subtitle} ·{" "}
                    <span className="tabular-nums">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={receiptBusyId === `${item.kind}-${item.id}`}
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
