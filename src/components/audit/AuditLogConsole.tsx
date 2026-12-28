"use client";

import Link from "next/link";
import { GovernanceAuditTab } from "@/components/audit/GovernanceAuditTab";
import { ReceiptsTab } from "@/components/audit/ReceiptsTab";
import { TransferAuditTab } from "@/components/audit/TransferAuditTab";
import type {
  AuditOrgOption,
  ReceiptResourceItem,
  SerializedAuditEvent,
} from "@/components/audit/types";
import { useAuditWorkspace } from "@/components/audit/useAuditWorkspace";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  DownloadIcon,
  PageGuide,
  SectionHeader,
  Tabs,
  type TabItem,
} from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";

export type {
  AuditOrgOption,
  ReceiptResourceItem,
  SerializedAuditEvent,
} from "@/components/audit/types";

interface AuditLogConsoleProps {
  initialEvents: SerializedAuditEvent[];
  currentUserId: string;
  planTier: PlanTier;
  encryptedTransferLabels: Record<string, string>;
  organizations?: readonly AuditOrgOption[];
  receiptResources?: readonly ReceiptResourceItem[];
}

export function AuditLogConsole({
  initialEvents,
  currentUserId,
  planTier,
  encryptedTransferLabels,
  organizations = [],
  receiptResources = [],
}: AuditLogConsoleProps) {
  const audit = useAuditWorkspace({
    initialEvents,
    currentUserId,
    planTier,
    encryptedTransferLabels,
  });

  const tabItems: TabItem[] = [
    {
      id: "transfer",
      label: "Transfer Audit",
      badge: (
        <Badge variant="neutral" size="sm">
          {audit.events.length}
        </Badge>
      ),
      content: (
        <TransferAuditTab
          verifyError={audit.verifyError}
          onDismissVerifyError={() => audit.setVerifyError(null)}
          verificationResult={audit.verificationResult}
          searchQuery={audit.searchQuery}
          onSearchQueryChange={audit.setSearchQuery}
          eventTypeFilter={audit.eventTypeFilter}
          onEventTypeFilterChange={audit.setEventTypeFilter}
          scopeFilter={audit.scopeFilter}
          onScopeFilterChange={audit.setScopeFilter}
          fromDate={audit.fromDate}
          onFromDateChange={audit.setFromDate}
          toDate={audit.toDate}
          onToDateChange={audit.setToDate}
          onClearFilters={audit.clearFilters}
          isUnlocked={audit.isUnlocked}
          hasEncryptedLabels={audit.hasEncryptedLabels}
          canUnlockVault={audit.canUnlockVault}
          onOpenUnlockModal={audit.openUnlockModal}
          filteredEvents={audit.filteredEvents}
          visibleLabels={audit.visibleLabels}
        />
      ),
    },
    {
      id: "governance",
      label: "Governance Audit",
      badge: (
        <Badge variant="neutral" size="sm">
          {audit.govEvents.length}
        </Badge>
      ),
      content: (
        <GovernanceAuditTab
          govScope={audit.govScope}
          onGovScopeChange={audit.setGovScope}
          organizations={organizations}
          govEvents={audit.govEvents}
          govLoading={audit.govLoading}
          govVerifying={audit.govVerifying}
          govError={audit.govError}
          onDismissGovError={() => audit.setGovError(null)}
          govVerification={audit.govVerification}
          canExportAudit={audit.canExportAudit}
          packBusy={audit.packBusy}
          onVerifyGovernanceChain={() => void audit.handleVerifyGovernanceChain()}
          onExportGovJson={audit.handleExportGovJson}
          onExportCompliancePack={(scope) =>
            void audit.handleExportCompliancePack(scope)
          }
        />
      ),
    },
    {
      id: "receipts",
      label: "Receipts",
      badge: (
        <Badge variant="neutral" size="sm">
          {receiptResources.length}
        </Badge>
      ),
      content: (
        <ReceiptsTab
          receiptResources={receiptResources}
          receiptBusyId={audit.receiptBusyId}
          receiptError={audit.receiptError}
          onDismissReceiptError={() => audit.setReceiptError(null)}
          onDownloadReceipt={(item) => void audit.handleDownloadReceipt(item)}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <SectionHeader
        as="h1"
        eyebrow="Tamper-Evident Activity Trail"
        title="Audit Log & Sign-Off Receipts"
        description="Every delivery, deletion, and team change is recorded in a tamper-evident activity chain. Verify chain integrity in your browser or export logs for compliance review."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={audit.isVerifying}
              onClick={() => void audit.handleVerifyChainIntegrity()}
            >
              {audit.isVerifying
                ? "Verifying Chain..."
                : "Verify Chain Integrity"}
            </Button>
            {audit.canExportAudit ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={audit.filteredEvents.length === 0}
                  onClick={audit.handleExportJson}
                >
                  Export JSON
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={audit.filteredEvents.length === 0}
                  onClick={audit.handleExportCsv}
                >
                  Export CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={audit.packBusy}
                  leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                  onClick={() => void audit.handleExportCompliancePack("user")}
                >
                  Export compliance pack
                </Button>
              </>
            ) : (
              <Link
                href="/app/billing"
                className={buttonStyles({ variant: "outline", size: "sm" })}
              >
                Export CSV / JSON (Pro)
              </Link>
            )}
          </div>
        }
      />

      {audit.packError && (
        <AlertBanner
          variant="danger"
          onDismiss={() => audit.setPackError(null)}
        >
          {audit.packError}
        </AlertBanner>
      )}

      <PageGuide
        storageKey="audit"
        defaultOpen={false}
        summary="Keep proof of every open, upload, deletion, and team security change for your records or compliance binder — without exposing file contents or filenames."
        steps={[
          {
            title: "Transfer Audit",
            detail: "See when links were opened, expired, or permanently deleted.",
          },
          {
            title: "Governance Audit",
            detail: "Track team role changes, policy updates, and API key activity.",
          },
          {
            title: "Receipts & Verification",
            detail: "Download signed deletion receipts or verify log integrity in one click.",
          },
        ]}
        compareNote="Need to independently verify a downloaded receipt?"
        compareLinks={[{ label: "Open /verify Lab", href: "/verify" }]}
      />

      <Tabs
        items={tabItems}
        defaultValue="transfer"
        ariaLabel="Audit and Compliance Views"
        wrap
      />
    </div>
  );
}
