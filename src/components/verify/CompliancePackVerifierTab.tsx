"use client";

import { useState, type ChangeEvent, type DragEvent } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Input,
  Textarea,
} from "@/components/ui";
import {
  type CompliancePackPayload,
  type CompliancePackVerificationResult,
  verifyCompliancePack,
} from "@/lib/receipts/compliance-pack";
import { buildSampleCompliancePack } from "@/lib/verify/inspector";

export function CompliancePackVerifierTab() {
  const [packJsonInput, setPackJsonInput] = useState("");
  const [pubKeyOverride, setPubKeyOverride] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [result, setResult] =
    useState<CompliancePackVerificationResult | null>(null);
  const [parsedPack, setParsedPack] = useState<CompliancePackPayload | null>(
    null,
  );
  const [parseError, setParseError] = useState<string | null>(null);

  async function runVerification(rawText: string) {
    setParseError(null);
    setResult(null);
    setParsedPack(null);
    try {
      const parsed = JSON.parse(rawText) as unknown;
      const verified = await verifyCompliancePack(
        parsed,
        pubKeyOverride.trim() || null,
      );
      setResult(verified);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "pack" in parsed &&
        typeof (parsed as { pack?: unknown }).pack === "object" &&
        (parsed as { pack?: unknown }).pack !== null
      ) {
        setParsedPack((parsed as { pack: CompliancePackPayload }).pack);
      }
    } catch (err) {
      setParseError(
        err instanceof Error
          ? err.message
          : "Compliance pack JSON could not be parsed.",
      );
    }
  }

  async function handleLoadSamplePack(tampered: boolean) {
    setParseError(null);
    try {
      const sample = await buildSampleCompliancePack(tampered);
      setPackJsonInput(sample);
      await runVerification(sample);
    } catch (err) {
      setParseError(
        err instanceof Error
          ? err.message
          : "Sample compliance pack generation is unavailable in this browser.",
      );
    }
  }

  async function handleFileInput(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    setPackJsonInput(text);
    await runVerification(text);
  }

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const text = await file.text();
    setPackJsonInput(text);
    await runVerification(text);
  }

  return (
    <Card padding="md" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-fg">
            Offline Auditor Compliance Pack Verifier
          </h2>
          <p className="mt-1 text-xs text-fg-secondary">
            Drop or paste any exported{" "}
            <span className="font-mono text-fg">gateward-compliance-pack-*.json</span>{" "}
            file to verify the server Ed25519 signature, SHA-256 transfer &amp;
            governance hash chains, and chained multi-party attestations completely
            offline via Web Crypto.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleLoadSamplePack(false)}
          >
            Valid Sample Pack
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => void handleLoadSamplePack(true)}
          >
            Tampered Sample
          </Button>
        </div>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => void handleDrop(e)}
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4 transition-colors ${
          isDragging
            ? "border-accent bg-accent-soft/40"
            : "border-border-strong bg-surface-subtle"
        }`}
      >
        <div className="space-y-0.5 text-xs">
          <p className="font-medium text-fg">
            Drop compliance pack JSON here or select a local file
          </p>
          <p className="text-[11px] text-muted">
            Zero network requests or Gateward account login required.
          </p>
        </div>
        <label
          htmlFor="compliance-pack-file-input"
          className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-border-strong bg-surface px-3 text-xs font-medium text-fg shadow-2xs transition-colors hover:bg-surface-subtle"
        >
          <span>Choose .json file</span>
          <input
            id="compliance-pack-file-input"
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleFileInput(e)}
            className="sr-only"
          />
        </label>
      </div>

      <Input
        id="compliance-pack-pubkey"
        label="Expected Ed25519 public key (Base64URL raw, optional)"
        monospace
        value={pubKeyOverride}
        onChange={(e) => setPubKeyOverride(e.target.value)}
        placeholder="Leave blank to verify against public_key embedded in the compliance pack"
      />

      <Textarea
        id="compliance-pack-json"
        label="Compliance pack JSON (gateward-compliance-pack-v1)"
        monospace
        rows={7}
        value={packJsonInput}
        onChange={(e) => setPackJsonInput(e.target.value)}
        placeholder='{"algorithm":"Ed25519","pack":{"schema":"gateward-compliance-pack-v1",...}}'
      />

      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={!packJsonInput.trim()}
          onClick={() => void runVerification(packJsonInput)}
        >
          Verify compliance pack offline
        </Button>
      </div>

      {parseError && (
        <AlertBanner variant="danger" onDismiss={() => setParseError(null)}>
          {parseError}
        </AlertBanner>
      )}

      {result && (
        <div className="space-y-3">
          <AlertBanner
            variant={result.valid ? "success" : "danger"}
            title={
              result.valid
                ? "Compliance Pack Verified Intact (Ed25519 + SHA-256)"
                : "Compliance Pack Verification Failed"
            }
          >
            {result.valid ? (
              <div className="space-y-1 break-all font-mono text-xs">
                <p>
                  Scope: {result.scopeType} ({result.scopeId})
                </p>
                <p>
                  Signing Key ID: {result.keyId} · Exported:{" "}
                  {result.exportedAt
                    ? new Date(result.exportedAt).toLocaleString()
                    : "unknown"}
                </p>
              </div>
            ) : (
              <p className="break-words font-mono text-xs">
                {result.reason ?? "One or more cryptographic checks failed."}
              </p>
            )}
          </AlertBanner>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-surface-subtle p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-fg">Top-level Ed25519 signature</span>
                <Badge
                  size="sm"
                  variant={result.packSignature.valid ? "accent" : "danger"}
                >
                  {result.packSignature.valid ? "Valid" : "Invalid"}
                </Badge>
              </div>
              <p className="mt-1 text-[11px] text-muted">
                {result.packSignature.valid
                  ? `Signed by key ${result.keyId ?? "unknown"}`
                  : result.packSignature.reason}
              </p>
            </div>

            <div className="rounded-lg border border-border bg-surface-subtle p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-fg">Transfer SHA-256 audit chain</span>
                <Badge
                  size="sm"
                  variant={result.transferAuditChain.valid ? "accent" : "danger"}
                >
                  {result.transferAuditChain.valid
                    ? result.transferAuditChain.anchoredFromGenesis
                      ? "Verified from genesis"
                      : "Verified contiguous window"
                    : "Failed"}
                </Badge>
              </div>
              <p className="mt-1 text-[11px] text-muted">
                {result.transferAuditChain.valid
                  ? `${result.transferAuditChain.checkedCount} event${result.transferAuditChain.checkedCount === 1 ? "" : "s"} checked${result.transferAuditChain.truncated ? " (window truncated at cap)" : ""}`
                  : result.transferAuditChain.reason}
              </p>
            </div>

            <div className="rounded-lg border border-border bg-surface-subtle p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-fg">Governance SHA-256 audit chain</span>
                <Badge
                  size="sm"
                  variant={result.governanceAuditChain.valid ? "accent" : "danger"}
                >
                  {result.governanceAuditChain.valid
                    ? result.governanceAuditChain.anchoredFromGenesis
                      ? "Verified from genesis"
                      : "Verified contiguous window"
                    : "Failed"}
                </Badge>
              </div>
              <p className="mt-1 text-[11px] text-muted">
                {result.governanceAuditChain.valid
                  ? `${result.governanceAuditChain.checkedCount} event${result.governanceAuditChain.checkedCount === 1 ? "" : "s"} checked${result.governanceAuditChain.truncated ? " (window truncated at cap)" : ""}`
                  : result.governanceAuditChain.reason}
              </p>
            </div>

            <div className="rounded-lg border border-border bg-surface-subtle p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-fg">Client attestation receipts</span>
                <Badge
                  size="sm"
                  variant={result.attestations.valid ? "accent" : "danger"}
                >
                  {result.attestations.valid ? "Valid" : "Failed"}
                </Badge>
              </div>
              <p className="mt-1 text-[11px] text-muted">
                {result.attestations.valid
                  ? `${result.attestations.checkedCount} receipt${result.attestations.checkedCount === 1 ? "" : "s"} across ${result.attestations.transferCount} transfer${result.attestations.transferCount === 1 ? "" : "s"} (${result.attestations.multiStepTransfers} multi-party)`
                  : result.attestations.reason}
              </p>
            </div>
          </div>

          {parsedPack?.policy_snapshot && (
            <div className="rounded-lg border border-border bg-surface-subtle p-3 text-xs">
              <p className="font-medium text-fg">Organization policy snapshot</p>
              <p className="mt-1 break-all font-mono text-[11px] text-fg-secondary">
                require_pin={String(parsedPack.policy_snapshot.require_pin)} ·
                split_key_email={String(parsedPack.policy_snapshot.require_split_key_email)} ·
                force_burn={String(parsedPack.policy_snapshot.force_burn_after_view)} ·
                watermark_preview={String(parsedPack.policy_snapshot.enforce_watermark_preview)} ·
                max_ttl={parsedPack.policy_snapshot.max_ttl_seconds ?? "default"}
              </p>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
