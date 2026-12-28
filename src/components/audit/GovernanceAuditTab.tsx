"use client";

import type {
  AuditOrgOption,
  SerializedGovernanceEvent,
} from "@/components/audit/types";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Select,
  ShieldIcon,
} from "@/components/ui";
import type { GovernanceChainVerificationResult } from "@/lib/audit/governance";

interface GovernanceAuditTabProps {
  govScope: string;
  onGovScopeChange: (scope: string) => void;
  organizations: readonly AuditOrgOption[];
  govEvents: readonly SerializedGovernanceEvent[];
  govLoading: boolean;
  govVerifying: boolean;
  govError: string | null;
  onDismissGovError: () => void;
  govVerification: GovernanceChainVerificationResult | null;
  canExportAudit: boolean;
  packBusy: boolean;
  onVerifyGovernanceChain: () => void;
  onExportGovJson: () => void;
  onExportCompliancePack: (scope: string) => void;
}

export function GovernanceAuditTab({
  govScope,
  onGovScopeChange,
  organizations,
  govEvents,
  govLoading,
  govVerifying,
  govError,
  onDismissGovError,
  govVerification,
  canExportAudit,
  packBusy,
  onVerifyGovernanceChain,
  onExportGovJson,
  onExportCompliancePack,
}: GovernanceAuditTabProps) {
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-end justify-between gap-4">
          <Select
            id="gov-scope-select"
            label="Governance Audit Chain Scope"
            value={govScope}
            onChange={(e) => onGovScopeChange(e.target.value)}
            wrapperClassName="w-full sm:min-w-64"
          >
            <option value="user">Personal Account Governance Chain</option>
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>
                Organization: {org.name}
              </option>
            ))}
          </Select>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={govVerifying}
              onClick={onVerifyGovernanceChain}
            >
              {govVerifying
                ? "Verifying Governance Chain..."
                : "Verify Governance Chain"}
            </Button>
            {canExportAudit && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={govEvents.length === 0}
                  onClick={onExportGovJson}
                >
                  Export Governance JSON
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={packBusy}
                  onClick={() => onExportCompliancePack(govScope)}
                >
                  Export compliance pack
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {govError && (
        <AlertBanner variant="danger" onDismiss={onDismissGovError}>
          {govError}
        </AlertBanner>
      )}

      {govVerification && (
        <AlertBanner
          variant={govVerification.valid ? "success" : "danger"}
          title={
            govVerification.valid
              ? "Governance SHA-256 Chain Verified"
              : "Governance Chain Integrity Failure"
          }
        >
          {govVerification.valid ? (
            <span>
              {govVerification.totalChecked} governance events verified intact
              in your browser.
            </span>
          ) : (
            <span className="font-mono">
              {govVerification.reason} (seq #{govVerification.brokenAtSeq})
            </span>
          )}
        </AlertBanner>
      )}

      <Card padding="none" className="overflow-hidden">
        {govLoading ? (
          <div className="space-y-3 p-6" aria-busy="true">
            <span className="sr-only">Loading governance events...</span>
            <div className="gw-skeleton h-4 w-48" />
            <div className="gw-skeleton h-10 w-full" />
            <div className="gw-skeleton h-10 w-full" />
          </div>
        ) : govEvents.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<ShieldIcon className="h-5 w-5" />}
              title="No governance events recorded in this scope"
              description="API key creation, session revocation, password resets, team role changes, and security policy updates are permanently recorded in a tamper-evident log."
            />
          </div>
        ) : (
          <>
            <div className="divide-y divide-border md:hidden">
              {govEvents.map((ev) => (
                <div key={ev.id} className="min-w-0 space-y-2 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono tabular-nums text-muted">#{ev.seq}</span>
                    <Badge variant="accent">{ev.event_type}</Badge>
                  </div>
                  <p className="break-all font-mono text-fg-secondary">
                    Target: {ev.target_id ?? "-"}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                    <span className="font-mono">
                      Hash {ev.event_hash.slice(0, 12)}…
                    </span>
                    <span className="font-mono tabular-nums">{ev.created_at}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface-subtle/70 text-[11px] font-medium text-muted">
                    <th scope="col" className="px-4 py-3">Seq</th>
                    <th scope="col" className="px-4 py-3">Event</th>
                    <th scope="col" className="px-4 py-3">Target</th>
                    <th scope="col" className="px-4 py-3">IP hash</th>
                    <th scope="col" className="px-4 py-3">Verification hash</th>
                    <th scope="col" className="px-4 py-3">Timestamp (UTC)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {govEvents.map((ev) => (
                    <tr key={ev.id} className="transition-colors hover:bg-canvas/70">
                      <td className="px-4 py-3 font-mono tabular-nums whitespace-nowrap text-muted">
                        #{ev.seq}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge variant="accent">{ev.event_type}</Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-fg-secondary">
                        {ev.target_id ?? "-"}
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-muted">
                        {ev.ip_hash_prefix}
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-fg-secondary">
                        {ev.event_hash.slice(0, 12)}…
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums whitespace-nowrap text-fg-secondary">
                        {ev.created_at}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
