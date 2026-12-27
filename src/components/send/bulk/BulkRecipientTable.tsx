"use client";

import { useState, type ChangeEvent } from "react";
import {
  MAX_BULK_RECIPIENTS_HARD_CAP,
  parseRecipientCsv,
  type CsvParseResult,
  type ParsedCsvRecipient,
} from "@/lib/batches/csv";
import type { BulkRowProgress, BulkRowState } from "@/lib/batches/runner";
import type { PlanTier } from "@/lib/entitlements/plans";
import {
  AlertBanner,
  Badge,
  Button,
  FileCheckIcon,
  Input,
  Textarea,
} from "@/components/ui";

interface BulkRecipientTableProps {
  recipients: readonly ParsedCsvRecipient[];
  maxRecipients: number;
  planTier: PlanTier;
  pinRequired: boolean;
  sharedPin: string;
  allowedDomains?: readonly string[] | null;
  rowProgressByEmail: Readonly<Record<string, BulkRowProgress>>;
  isRunning: boolean;
  onRecipientsChange: (next: ParsedCsvRecipient[]) => void;
  onClearProgress: () => void;
}

const PROGRESS_BADGE: Record<
  BulkRowState,
  { variant: "neutral" | "info" | "accent" | "success" | "danger"; label: string }
> = {
  queued: { variant: "neutral", label: "Queued" },
  encrypting: { variant: "info", label: "Encrypting" },
  uploading: { variant: "accent", label: "Uploading" },
  sending: { variant: "info", label: "Sending email" },
  sent: { variant: "success", label: "Sent" },
  failed: { variant: "danger", label: "Failed" },
};

function isEmailSyntacticallyValid(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function isDomainPermitted(
  email: string,
  allowedDomains?: readonly string[] | null,
): boolean {
  if (!allowedDomains || allowedDomains.length === 0) return true;
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex === -1) return false;
  const domain = trimmed.slice(atIndex + 1);
  return allowedDomains.some((d) => d.trim().toLowerCase() === domain);
}

export function BulkRecipientTable({
  recipients,
  maxRecipients,
  planTier,
  pinRequired,
  sharedPin,
  allowedDomains,
  rowProgressByEmail,
  isRunning,
  onRecipientsChange,
  onClearProgress,
}: BulkRecipientTableProps) {
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [csvFeedback, setCsvFeedback] = useState<CsvParseResult | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const effectiveCap = Math.min(maxRecipients, MAX_BULK_RECIPIENTS_HARD_CAP);

  function applyParsedCsv(rawCsv: string) {
    const parsed = parseRecipientCsv(rawCsv, effectiveCap);
    setCsvFeedback(parsed);
    setFileError(null);
    if (parsed.validRows.length > 0) {
      onClearProgress();
      onRecipientsChange([...parsed.validRows]);
    }
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      setFileError("CSV file exceeds the 2 MiB client parser limit.");
      return;
    }

    try {
      const text = await file.text();
      applyParsedCsv(text);
    } catch {
      setFileError("Unable to read the selected CSV file.");
    }
  }

  function handlePasteImport() {
    if (!pasteText.trim()) {
      setFileError("Paste CSV rows or recipient email addresses first.");
      return;
    }
    applyParsedCsv(pasteText);
    setShowPasteBox(false);
  }

  function handleAddEmptyRow() {
    if (recipients.length >= effectiveCap) return;
    onClearProgress();
    onRecipientsChange([
      ...recipients,
      {
        rowNumber: recipients.length + 1,
        email: "",
        name: "",
        note: "",
        pin: "",
      },
    ]);
  }

  function handleRowFieldChange(
    index: number,
    field: "email" | "name" | "note" | "pin",
    value: string,
  ) {
    onClearProgress();
    onRecipientsChange(
      recipients.map((row, idx) =>
        idx === index ? { ...row, [field]: value } : row,
      ),
    );
  }

  function handleRemoveRow(index: number) {
    onClearProgress();
    onRecipientsChange(recipients.filter((_, idx) => idx !== index));
  }

  function handleClearAll() {
    onClearProgress();
    setCsvFeedback(null);
    setFileError(null);
    onRecipientsChange([]);
  }

  const normalizedCounts = new Map<string, number>();
  for (const row of recipients) {
    const key = row.email.trim().toLowerCase();
    if (key) {
      normalizedCounts.set(key, (normalizedCounts.get(key) ?? 0) + 1);
    }
  }

  const domainMismatchCount = recipients.filter(
    (r) =>
      isEmailSyntacticallyValid(r.email) &&
      !isDomainPermitted(r.email, allowedDomains),
  ).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-fg">
            Recipients ({recipients.length} / {effectiveCap})
          </h3>
          <p className="text-xs text-muted">
            CSV parsing happens strictly in your browser. Nothing is uploaded until dispatch starts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={planTier === "team" ? "accent" : "neutral"}>
            {planTier === "free"
              ? "Free cap: 5"
              : planTier === "pro"
                ? "Pro cap: 25"
                : "Team cap: 50"}
          </Badge>

          <label
            htmlFor="bulk-csv-file-input"
            className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg shadow-2xs transition-colors hover:border-border-strong hover:bg-surface-subtle ${
              isRunning ? "pointer-events-none opacity-45" : ""
            }`}
          >
            <FileCheckIcon className="h-3.5 w-3.5 text-accent" />
            <span>Import CSV</span>
            <input
              id="bulk-csv-file-input"
              type="file"
              accept=".csv,text/csv,text/plain"
              disabled={isRunning}
              onChange={(e) => void handleFileSelect(e)}
              className="sr-only"
            />
          </label>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={isRunning}
            onClick={() => {
              setShowPasteBox((prev) => !prev);
              setFileError(null);
            }}
          >
            {showPasteBox ? "Hide paste box" : "Paste CSV"}
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={isRunning || recipients.length >= effectiveCap}
            onClick={handleAddEmptyRow}
          >
            Add row
          </Button>

          {recipients.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isRunning}
              onClick={handleClearAll}
            >
              Clear
            </Button>
          )}
        </div>
      </div>

      {showPasteBox && (
        <div className="space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
          <Textarea
            id="bulk-csv-paste"
            label="Paste CSV or email rows"
            hint="Supports optional headers (email, name, note, pin) or one email per line."
            rows={5}
            monospace
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={"email,name,note,pin\nalice@acme.com,Alice Chen,Q4 K-1,948271\nbob@acme.com,Bob Patel,Q4 K-1,382910"}
          />
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowPasteBox(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handlePasteImport}
            >
              Parse rows locally
            </Button>
          </div>
        </div>
      )}

      {fileError && <AlertBanner variant="danger">{fileError}</AlertBanner>}

      {csvFeedback && (
        <AlertBanner
          variant={
            csvFeedback.rowErrors.length > 0 || csvFeedback.truncatedCount > 0
              ? "warning"
              : "success"
          }
          onDismiss={() => setCsvFeedback(null)}
        >
          <div className="space-y-1">
            <p>
              Loaded {csvFeedback.validRows.length} unique recipient
              {csvFeedback.validRows.length === 1 ? "" : "s"}
              {csvFeedback.duplicateCount > 0
                ? `, skipped ${csvFeedback.duplicateCount} duplicate${csvFeedback.duplicateCount === 1 ? "" : "s"}`
                : ""}
              {csvFeedback.truncatedCount > 0
                ? `, truncated ${csvFeedback.truncatedCount} beyond your ${effectiveCap}-recipient plan cap`
                : ""}
              .
            </p>
            {csvFeedback.rowErrors.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-xs">
                {csvFeedback.rowErrors.slice(0, 5).map((err, i) => (
                  <li key={`${err.rowNumber}-${i}`}>
                    Row {err.rowNumber}: {err.message}
                  </li>
                ))}
                {csvFeedback.rowErrors.length > 5 && (
                  <li>
                    And {csvFeedback.rowErrors.length - 5} more skipped rows.
                  </li>
                )}
              </ul>
            )}
          </div>
        </AlertBanner>
      )}

      {domainMismatchCount > 0 && allowedDomains && (
        <AlertBanner variant="danger">
          {domainMismatchCount} recipient
          {domainMismatchCount === 1 ? " is" : "s are"} outside the organization&apos;s
          allowed domains ({allowedDomains.join(", ")}). Update or remove highlighted rows before dispatching.
        </AlertBanner>
      )}

      {recipients.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong bg-surface-subtle px-5 py-8 text-center">
          <p className="text-sm font-medium text-fg">No recipients added yet</p>
          <p className="mt-1 text-xs text-muted">
            Import a client CSV (<span className="font-mono">email,name,note,pin</span>), paste a list, or add rows manually.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-surface gw-shadow-card">
          <table className="min-w-full divide-y divide-border text-left text-xs">
            <thead className="bg-surface-subtle/70 text-[11px] font-medium text-muted">
              <tr>
                <th className="px-3 py-2.5 font-medium">#</th>
                <th className="px-3 py-2.5 font-medium">Recipient email</th>
                <th className="px-3 py-2.5 font-medium">Name (label only)</th>
                <th className="px-3 py-2.5 font-medium">Private note / custom line</th>
                <th className="px-3 py-2.5 font-medium">Per-recipient PIN</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 text-right font-medium">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {recipients.map((row, idx) => {
                const normalized = row.email.trim().toLowerCase();
                const isEmailValid = isEmailSyntacticallyValid(row.email);
                const isDuplicate =
                  normalized.length > 0 &&
                  (normalizedCounts.get(normalized) ?? 0) > 1;
                const domainDenied =
                  isEmailValid && !isDomainPermitted(row.email, allowedDomains);
                const rowPin = row.pin.trim();
                const fallbackPin = sharedPin.trim();
                const missingRequiredPin =
                  pinRequired && rowPin.length === 0 && fallbackPin.length < 6;
                const invalidRowPin =
                  rowPin.length > 0 && rowPin.length < 6;

                const progress = normalized
                  ? rowProgressByEmail[normalized]
                  : undefined;

                return (
                  <tr
                    key={`${row.rowNumber}-${idx}`}
                    className={
                      domainDenied || isDuplicate
                        ? "bg-danger-soft/35"
                        : "hover:bg-surface-subtle/60"
                    }
                  >
                    <td className="px-3 py-2 font-mono tabular-nums text-muted">
                      {idx + 1}
                    </td>
                    <td className="min-w-52 px-3 py-2">
                      <Input
                        aria-label={`Recipient ${idx + 1} email`}
                        type="email"
                        disabled={isRunning}
                        value={row.email}
                        placeholder="client@firm.com"
                        error={
                          row.email.trim().length > 0 && !isEmailValid
                            ? "Invalid email"
                            : isDuplicate
                              ? "Duplicate"
                              : domainDenied
                                ? "Domain blocked by policy"
                                : undefined
                        }
                        onChange={(e) =>
                          handleRowFieldChange(idx, "email", e.target.value)
                        }
                      />
                    </td>
                    <td className="min-w-36 px-3 py-2">
                      <Input
                        aria-label={`Recipient ${idx + 1} name`}
                        type="text"
                        disabled={isRunning}
                        value={row.name}
                        placeholder="Client name"
                        onChange={(e) =>
                          handleRowFieldChange(idx, "name", e.target.value)
                        }
                      />
                    </td>
                    <td className="min-w-44 px-3 py-2">
                      <Input
                        aria-label={`Recipient ${idx + 1} note`}
                        type="text"
                        disabled={isRunning}
                        value={row.note}
                        placeholder="Reference or note"
                        onChange={(e) =>
                          handleRowFieldChange(idx, "note", e.target.value)
                        }
                      />
                    </td>
                    <td className="min-w-32 px-3 py-2">
                      <Input
                        aria-label={`Recipient ${idx + 1} PIN`}
                        type="text"
                        monospace
                        disabled={isRunning}
                        value={row.pin}
                        placeholder={
                          pinRequired ? "Required (or fallback)" : "Optional"
                        }
                        error={
                          invalidRowPin
                            ? "Min 6 chars"
                            : missingRequiredPin
                              ? "PIN required"
                              : undefined
                        }
                        onChange={(e) =>
                          handleRowFieldChange(idx, "pin", e.target.value)
                        }
                      />
                    </td>
                    <td className="px-3 py-2">
                      {progress ? (
                        <div className="space-y-1">
                          <Badge
                            size="sm"
                            dot
                            variant={PROGRESS_BADGE[progress.state].variant}
                          >
                            {PROGRESS_BADGE[progress.state].label}
                          </Badge>
                          {progress.error && (
                            <p className="max-w-48 text-[11px] leading-snug text-danger-fg">
                              {progress.error}
                            </p>
                          )}
                        </div>
                      ) : (
                        <Badge size="sm" variant="neutral">
                          Ready
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isRunning}
                        onClick={() => handleRemoveRow(idx)}
                      >
                        Remove
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
