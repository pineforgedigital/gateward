"use client";

import { useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Textarea,
} from "@/components/ui";
import { verifyAuditChain } from "@/lib/audit/chain";
import { verifyGovernanceAuditChain } from "@/lib/audit/governance";
import {
  buildSampleAuditChain,
  buildSampleGovernanceChain,
  detectAuditExportKind,
  parseAuditExportJson,
  parseGovernanceAuditExportJson,
} from "@/lib/verify/inspector";

interface VerifiedEntrySummary {
  seq: number;
  id: string;
  eventType: string;
  createdAt: string;
  eventHash: string;
}

interface UnifiedVerificationResult {
  kind: "transfer" | "governance";
  valid: boolean;
  totalChecked: number;
  headHash: string | null;
  brokenAtSeq: number | null;
  reason: string | null;
}

export function AuditChainVerifierTab() {
  const [auditJsonInput, setAuditJsonInput] = useState("");
  const [entries, setEntries] = useState<VerifiedEntrySummary[]>([]);
  const [auditResult, setAuditResult] =
    useState<UnifiedVerificationResult | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [isVerifyingAudit, setIsVerifyingAudit] = useState(false);

  async function verifyAuditText(rawText: string) {
    setIsVerifyingAudit(true);
    setAuditError(null);
    setAuditResult(null);

    try {
      const kind = detectAuditExportKind(rawText);
      if (kind === "governance") {
        const parsed = parseGovernanceAuditExportJson(rawText);
        if (!parsed.ok) {
          setEntries([]);
          setAuditError(parsed.error);
          return;
        }
        setEntries(
          parsed.entries.map((ev) => ({
            seq: ev.seq,
            id: ev.id,
            eventType: `${ev.scopeType}:${ev.eventType}`,
            createdAt: ev.createdAt,
            eventHash: ev.eventHash,
          })),
        );
        const res = await verifyGovernanceAuditChain(parsed.entries);
        setAuditResult({ kind: "governance", ...res });
        return;
      }

      const parsed = parseAuditExportJson(rawText);
      if (!parsed.ok) {
        setEntries([]);
        setAuditError(parsed.error);
        return;
      }

      setEntries(
        parsed.entries.map((ev) => ({
          seq: ev.seq,
          id: ev.id,
          eventType: ev.eventType,
          createdAt: ev.createdAt,
          eventHash: ev.eventHash,
        })),
      );
      const res = await verifyAuditChain(parsed.entries);
      setAuditResult({ kind: "transfer", ...res });
    } catch (error) {
      setAuditError(
        error instanceof Error
          ? error.message
          : "Unable to verify audit JSON.",
      );
    } finally {
      setIsVerifyingAudit(false);
    }
  }

  async function handleLoadSampleChain(
    kind: "transfer" | "governance",
    tampered: boolean,
  ) {
    const sample =
      kind === "governance"
        ? await buildSampleGovernanceChain(tampered)
        : await buildSampleAuditChain(tampered);
    setAuditJsonInput(sample);
    await verifyAuditText(sample);
  }

  async function handleAuditFileUpload(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setAuditJsonInput(text);
    await verifyAuditText(text);
  }

  return (
    <div className="space-y-6">
      <Card padding="md" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-fg">
              Paste or Upload Exported Audit JSON
            </h2>
            <p className="mt-0.5 text-xs text-fg-secondary">
              Supports both Transfer Audit exports (
              <span className="font-mono">gateward-audit-v1</span>) and
              Governance Audit exports (
              <span className="font-mono">gateward-gov-audit-v1</span>) from{" "}
              <span className="font-mono">/app/audit</span> strictly in your
              browser.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleLoadSampleChain("transfer", false)}
            >
              Valid Transfer Sample
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleLoadSampleChain("governance", false)}
            >
              Valid Governance Sample
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => void handleLoadSampleChain("transfer", true)}
            >
              Tampered Sample (#3)
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label
            htmlFor="audit-json-file"
            className="font-mono text-[11px] font-medium tracking-wider text-muted uppercase"
          >
            Import .json File:
          </label>
          <input
            id="audit-json-file"
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleAuditFileUpload(e)}
            className="w-full max-w-full text-xs text-fg-secondary file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-border file:bg-elevated file:px-3 file:py-1.5 file:font-mono file:text-xs file:text-fg"
          />
        </div>

        <Textarea
          aria-label="Exported Gateward Audit JSON"
          monospace
          rows={8}
          value={auditJsonInput}
          onChange={(e) => setAuditJsonInput(e.target.value)}
          placeholder='Paste exported `{ "events": [...] }` JSON here...'
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="font-mono text-[11px] text-muted">
            Algorithms: SHA-256(gateward-audit-v1|...) &amp;
            SHA-256(gateward-gov-audit-v1|...)
          </span>
          <Button
            type="button"
            variant="primary"
            size="md"
            loading={isVerifyingAudit}
            loadingLabel="Verifying Hashes..."
            disabled={isVerifyingAudit || auditJsonInput.trim().length === 0}
            onClick={() => void verifyAuditText(auditJsonInput)}
          >
            Verify SHA-256 Chain Locally
          </Button>
        </div>

        {auditError && (
          <AlertBanner variant="danger">{auditError}</AlertBanner>
        )}
      </Card>

      {auditResult && (
        <Card padding="md" className="space-y-4">
          <AlertBanner
            variant={auditResult.valid ? "success" : "danger"}
            title={
              auditResult.valid
                ? `${auditResult.kind === "governance" ? "Governance" : "Transfer"} SHA-256 Chain Verified (${auditResult.totalChecked} events intact)`
                : `Tampering Detected at seq #${auditResult.brokenAtSeq}`
            }
            action={
              <Badge variant={auditResult.valid ? "accent" : "danger"} size="sm">
                {auditResult.kind === "governance"
                  ? "gateward-gov-audit-v1"
                  : "gateward-audit-v1"}
              </Badge>
            }
          >
            <span className="block min-w-0 break-all font-mono text-[11px]">
              {auditResult.valid
                ? `Head digest: ${auditResult.headHash ?? "n/a"}`
                : auditResult.reason}
            </span>
          </AlertBanner>

          {entries.length > 0 && (
            <div className="divide-y divide-border rounded-lg border border-warm-border bg-warm-canvas">
              {entries.map((ev) => {
                const isBroken = auditResult.brokenAtSeq === ev.seq;
                return (
                  <div
                    key={`${ev.seq}-${ev.id}`}
                    className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 font-mono text-xs ${
                      isBroken ? "bg-danger/15 text-danger-fg" : "text-fg"
                    }`}
                  >
                    <span>
                      #{ev.seq} · {ev.eventType} · {ev.createdAt}
                    </span>
                    <span className="truncate text-[11px] text-muted">
                      {ev.eventHash.slice(0, 16)}…
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
