"use client";

import { Input, Select } from "@/components/ui";
import type { DropboxSummaryItem } from "@/lib/dropboxes/validation";
import type { PlanLimits } from "@/lib/entitlements/plans";

interface BulkDropboxConfigSectionProps {
  dropboxStrategy: "shared" | "per_client";
  onStrategyChange: (strategy: "shared" | "per_client") => void;
  sharedDropboxId: string;
  onSharedDropboxIdChange: (id: string) => void;
  scopedDropboxes: readonly DropboxSummaryItem[];
  dropboxTitle: string;
  onDropboxTitleChange: (title: string) => void;
  dropboxMaxSizeMb: number;
  onDropboxMaxSizeMbChange: (mb: number) => void;
  dropboxMaxSubmissions: number;
  onDropboxMaxSubmissionsChange: (count: number) => void;
  dropboxTtlDays: number;
  onDropboxTtlDaysChange: (days: number) => void;
  selectedOrgId: string;
  dropboxQuorum: string;
  onDropboxQuorumChange: (quorum: string) => void;
  customInviteNote: string;
  onCustomInviteNoteChange: (note: string) => void;
  limits: PlanLimits;
  isRunning: boolean;
}

export function BulkDropboxConfigSection({
  dropboxStrategy,
  onStrategyChange,
  sharedDropboxId,
  onSharedDropboxIdChange,
  scopedDropboxes,
  dropboxTitle,
  onDropboxTitleChange,
  dropboxMaxSizeMb,
  onDropboxMaxSizeMbChange,
  dropboxMaxSubmissions,
  onDropboxMaxSubmissionsChange,
  dropboxTtlDays,
  onDropboxTtlDaysChange,
  selectedOrgId,
  dropboxQuorum,
  onDropboxQuorumChange,
  customInviteNote,
  onCustomInviteNoteChange,
  limits,
  isRunning,
}: BulkDropboxConfigSectionProps) {
  return (
    <div className="space-y-4 rounded-xl border border-border bg-surface-subtle p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-fg">
            File Request strategy
          </h3>
          <p className="text-xs text-muted">
            Send unique invitation emails to a shared File Request or create an isolated File Request per client.
          </p>
        </div>

        <div className="inline-flex rounded-md border border-border bg-surface p-1">
          <button
            type="button"
            disabled={isRunning}
            onClick={() => onStrategyChange("per_client")}
            className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${dropboxStrategy === "per_client"
              ? "bg-elevated text-fg shadow-xs"
              : "text-muted hover:text-fg"
              }`}
          >
            New File Request per client
          </button>
          <button
            type="button"
            disabled={isRunning}
            onClick={() => onStrategyChange("shared")}
            className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${dropboxStrategy === "shared"
              ? "bg-elevated text-fg shadow-xs"
              : "text-muted hover:text-fg"
              }`}
          >
            Existing shared File Request
          </button>
        </div>
      </div>

      {dropboxStrategy === "shared" ? (
        <Select
          id="bulk-shared-dropbox-select"
          label="Target active File Request"
          disabled={isRunning}
          value={sharedDropboxId}
          onChange={(e) => onSharedDropboxIdChange(e.target.value)}
        >
          <option value="">Select an active File Request...</option>
          {scopedDropboxes.map((box) => (
            <option key={box.id} value={box.id}>
              {box.title} ({box.submissionCount}/{box.maxSubmissions})
            </option>
          ))}
        </Select>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            id="bulk-dropbox-title"
            label="Neutral File Request title"
            hint="Visible on the public upload page (avoid client PII)."
            disabled={isRunning}
            value={dropboxTitle}
            onChange={(e) => onDropboxTitleChange(e.target.value)}
          />
          <Input
            id="bulk-dropbox-size-mb"
            label="Max size per upload (MiB)"
            type="number"
            min={1}
            max={Math.round(limits.maxTransferSizeBytes / (1024 * 1024))}
            disabled={isRunning}
            value={String(dropboxMaxSizeMb)}
            onChange={(e) =>
              onDropboxMaxSizeMbChange(
                Math.max(1, Number(e.target.value) || 1),
              )
            }
          />
          <Input
            id="bulk-dropbox-max-submissions"
            label="Max submissions per box"
            type="number"
            min={1}
            max={100}
            disabled={isRunning}
            value={String(dropboxMaxSubmissions)}
            onChange={(e) =>
              onDropboxMaxSubmissionsChange(
                Math.max(1, Math.min(100, Number(e.target.value) || 1)),
              )
            }
          />
          <Input
            id="bulk-dropbox-ttl-days"
            label="Dropbox window (days)"
            type="number"
            min={1}
            max={7}
            disabled={isRunning}
            value={String(dropboxTtlDays)}
            onChange={(e) =>
              onDropboxTtlDaysChange(
                Math.max(1, Math.min(7, Number(e.target.value) || 1)),
              )
            }
          />
          {selectedOrgId && (
            <Input
              id="bulk-dropbox-quorum"
              label="Quorum threshold (optional)"
              type="number"
              min={2}
              max={10}
              disabled={isRunning}
              value={dropboxQuorum}
              placeholder="No quorum (1 key)"
              onChange={(e) => onDropboxQuorumChange(e.target.value)}
            />
          )}
        </div>
      )}

      <Input
        id="bulk-dropbox-note"
        label="Default invite note (overridden by CSV note column if present)"
        disabled={isRunning}
        maxLength={300}
        value={customInviteNote}
        placeholder="Please upload your signed engagement documents via this encrypted link."
        onChange={(e) => onCustomInviteNoteChange(e.target.value)}
      />
    </div>
  );
}
