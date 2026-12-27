"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ChecklistSlotsBuilder } from "@/components/dropbox/ChecklistSlotsBuilder";
import { useExpirationPreview } from "@/components/shared/useExpirationPreview";
import {
  SIZE_OPTIONS,
  TTL_OPTIONS,
  type ChecklistSlotDraft,
  type DropboxIntakeDraft,
} from "@/components/dropbox/types";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  HelpTip,
  Input,
  PlusIcon,
  Select,
} from "@/components/ui";
import { MAX_INTAKE_FIELDS } from "@/lib/crypto";
import {
  DEFAULT_RENAME_PATTERN_PRESETS,
  validateRenamePattern,
} from "@/lib/dropboxes/rename-pattern";
import type { PlanLimits } from "@/lib/entitlements/plans";
import type { MatterListItem } from "@/lib/matters/validation";
import type { ActiveOrgOption } from "@/lib/orgs/validation";
import {
  CHASE_CHECKPOINT_OPTIONS,
  MIN_REMINDER_LEAD_SECONDS,
} from "@/lib/reminders/constants";
import type { RequestTemplateItem } from "@/lib/templates/validation";
import { formatBytes } from "@/lib/transfers/format";

interface MatterSelectOption {
  id: string;
  label: string;
  matter: MatterListItem;
}

interface CreateDropboxCardProps {
  title: string;
  onTitleChange: (value: string) => void;
  scopeOrgId: string;
  onScopeOrgChange: (orgId: string) => void;
  activeOrganizations: ActiveOrgOption[];
  selectedOrg: ActiveOrgOption | null;
  selectedMatterId: string;
  onMatterChange: (matterId: string) => void;
  matterOptions: readonly MatterSelectOption[];
  templates: readonly RequestTemplateItem[];
  selectedTemplateId: string;
  onTemplateSelect: (templateId: string) => void;
  policyClampedNotice: string | null;
  maxTtlPolicySeconds: number | null;
  maxSizeBytes: number;
  onMaxSizeBytesChange: (bytes: number) => void;
  ttlSeconds: number;
  onTtlSecondsChange: (seconds: number) => void;
  maxSubmissions: number;
  onMaxSubmissionsChange: (count: number) => void;
  quorumThreshold: number | null;
  onQuorumThresholdChange: (threshold: number | null) => void;
  listedOnPortal: boolean;
  onListedOnPortalChange: (listed: boolean) => void;
  renamePattern: string;
  onRenamePatternChange: (value: string) => void;
  reminderOffsetsHours: number[];
  onToggleReminderOffset: (offsetHours: number) => void;
  reminderEmail: string;
  onReminderEmailChange: (value: string) => void;
  intakeDrafts: DropboxIntakeDraft[];
  onAddIntakeDraft: () => void;
  onUpdateIntakeDraft: (idx: number, patch: Partial<DropboxIntakeDraft>) => void;
  onRemoveIntakeDraft: (idx: number) => void;
  checklistDrafts: ChecklistSlotDraft[];
  onAddChecklistDraft: () => void;
  onUpdateChecklistDraft: (idx: number, patch: Partial<ChecklistSlotDraft>) => void;
  onMoveChecklistDraft: (idx: number, delta: -1 | 1) => void;
  onRemoveChecklistDraft: (idx: number) => void;
  limits: PlanLimits;
  isCreating: boolean;
  upgradeNotice: string | null;
  showMoreOptions?: boolean;
  onToggleMoreOptions?: () => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}

export function CreateDropboxCard({
  title,
  onTitleChange,
  scopeOrgId,
  onScopeOrgChange,
  activeOrganizations,
  selectedOrg,
  selectedMatterId,
  onMatterChange,
  matterOptions,
  templates,
  selectedTemplateId,
  onTemplateSelect,
  policyClampedNotice,
  maxTtlPolicySeconds,
  maxSizeBytes,
  onMaxSizeBytesChange,
  ttlSeconds,
  onTtlSecondsChange,
  maxSubmissions,
  onMaxSubmissionsChange,
  quorumThreshold,
  onQuorumThresholdChange,
  listedOnPortal,
  onListedOnPortalChange,
  renamePattern,
  onRenamePatternChange,
  reminderOffsetsHours,
  onToggleReminderOffset,
  reminderEmail,
  onReminderEmailChange,
  intakeDrafts,
  onAddIntakeDraft,
  onUpdateIntakeDraft,
  onRemoveIntakeDraft,
  checklistDrafts,
  onAddChecklistDraft,
  onUpdateChecklistDraft,
  onMoveChecklistDraft,
  onRemoveChecklistDraft,
  limits,
  isCreating,
  upgradeNotice,
  showMoreOptions: controlledShowMore,
  onToggleMoreOptions,
  onSubmit,
}: CreateDropboxCardProps) {
  const [uncontrolledShowMore, setUncontrolledShowMore] = useState(
    () =>
      quorumThreshold !== null ||
      listedOnPortal ||
      intakeDrafts.length > 0 ||
      checklistDrafts.length > 0,
  );
  const showMore = controlledShowMore ?? uncontrolledShowMore;
  const toggleMore =
    onToggleMoreOptions ??
    (() => setUncontrolledShowMore((prev) => !prev));
  const expirationPreview = useExpirationPreview(ttlSeconds);

  const activeChips: string[] = [];
  activeChips.push(`Max file: ${formatBytes(maxSizeBytes)}`);
  if (maxSubmissions !== 10) {
    activeChips.push(`Max uploads: ${maxSubmissions}`);
  }
  if (quorumThreshold !== null && selectedOrg) {
    activeChips.push(
      `Team approval: ${quorumThreshold} of ${selectedOrg.activeMemberCount}`,
    );
  }
  const renameValidation = validateRenamePattern(renamePattern);
  const effectiveRenameEnabled =
    Boolean(renamePattern.trim()) && renameValidation.ok;

  if (listedOnPortal) {
    activeChips.push("Listed on public portal");
  }
  if (effectiveRenameEnabled) {
    activeChips.push("Auto-rename downloads");
  }
  if (reminderOffsetsHours.length > 0) {
    activeChips.push(
      `Automatic Reminders (${reminderOffsetsHours.map((h) => `${h}h`).join(", ")})`,
    );
  }
  if (intakeDrafts.length > 0) {
    activeChips.push(
      `${intakeDrafts.length} ${intakeDrafts.length === 1 ? "intake question" : "intake questions"}`,
    );
  }
  if (checklistDrafts.length > 0) {
    activeChips.push(
      `${checklistDrafts.length} ${checklistDrafts.length === 1 ? "document slot" : "document slots"}`,
    );
  }

  return (
    <Card>
      <CardHeader>
        <p className="text-xs font-medium text-accent">Request files</p>
        <CardTitle>Create a file request link</CardTitle>
        <CardDescription>
          Share a private upload link (<span className="font-mono">/u/[id]</span>)
          so clients can submit encrypted files without creating an account.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {policyClampedNotice && (
          <AlertBanner variant="neutral">{policyClampedNotice}</AlertBanner>
        )}
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-4">
          {templates.length > 0 && (
            <Select
              id="dropbox-template"
              label="Apply request template (optional)"
              value={selectedTemplateId}
              onChange={(e) => onTemplateSelect(e.target.value)}
              wrapperClassName="sm:col-span-2"
            >
              <option value="">No template (custom settings)</option>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                  {tpl.organization_name ? ` (${tpl.organization_name})` : ""}
                </option>
              ))}
            </Select>
          )}

          {matterOptions.length > 0 && (
            <Select
              id="dropbox-matter"
              label="Link to Client Folder (optional)"
              value={selectedMatterId}
              onChange={(e) => onMatterChange(e.target.value)}
              wrapperClassName={
                templates.length > 0 ? "sm:col-span-2" : "sm:col-span-4"
              }
            >
              <option value="">Standalone request (no folder)</option>
              {matterOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </Select>
          )}

          <Input
            id="dropbox-title"
            label="Request title (shown on upload page)"
            required
            maxLength={120}
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder="e.g., Q4 Tax Documents"
            wrapperClassName="sm:col-span-2"
          />

          {activeOrganizations.length > 0 && (
            <Select
              id="dropbox-scope"
              label="Who can open submissions"
              value={scopeOrgId}
              onChange={(e) => onScopeOrgChange(e.target.value)}
              wrapperClassName="sm:col-span-2"
            >
              <option value="">Personal (only you)</option>
              {activeOrganizations.map((org) => (
                <option key={org.id} value={org.id}>
                  Team: {org.name} ({org.activeMemberCount} active{" "}
                  {org.activeMemberCount === 1 ? "member" : "members"})
                </option>
              ))}
            </Select>
          )}

          <Select
            id="dropbox-ttl"
            label="Automatically expire link after"
            value={ttlSeconds}
            hint={expirationPreview ?? undefined}
            onChange={(e) => onTtlSecondsChange(Number(e.target.value))}
            wrapperClassName={
              activeOrganizations.length > 0 ? "sm:col-span-2" : "sm:col-span-2"
            }
          >
            {TTL_OPTIONS.map((opt) => {
              const lockedByPlan = opt.seconds > limits.maxTtlSeconds;
              const lockedByPolicy =
                maxTtlPolicySeconds !== null && opt.seconds > maxTtlPolicySeconds;
              return (
                <option
                  key={opt.seconds}
                  value={opt.seconds}
                  disabled={lockedByPlan || lockedByPolicy}
                >
                  {opt.label}
                  {lockedByPlan
                    ? " (Pro/Team)"
                    : lockedByPolicy
                      ? " (Org policy)"
                      : ""}
                </option>
              );
            })}
          </Select>

          <div className="sm:col-span-4 rounded-md border border-border bg-surface-subtle">
            <button
              type="button"
              aria-expanded={showMore}
              onClick={toggleMore}
              className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface"
            >
              <div className="space-y-1">
                <div className="text-xs font-semibold text-fg">
                  More upload &amp; security options
                </div>
                {!showMore && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeChips.map((chip) => (
                      <Badge key={chip} variant="accent" size="sm">
                        {chip}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
              <span className="text-xs font-medium text-accent">
                {showMore ? "Hide options" : "Customize"}
              </span>
            </button>

            {showMore && (
              <div className="grid gap-4 border-t border-border p-4 sm:grid-cols-4">
                <Select
                  id="dropbox-size"
                  label="Max size per upload"
                  value={maxSizeBytes}
                  onChange={(e) => onMaxSizeBytesChange(Number(e.target.value))}
                >
                  {SIZE_OPTIONS.map((opt) => {
                    const lockedByPlan = opt.bytes > limits.maxTransferSizeBytes;
                    return (
                      <option
                        key={opt.bytes}
                        value={opt.bytes}
                        disabled={lockedByPlan}
                      >
                        {opt.label}
                        {lockedByPlan ? " (Pro/Team)" : ""}
                      </option>
                    );
                  })}
                </Select>

                <Input
                  id="dropbox-max-subs"
                  label="Max uploads allowed"
                  type="number"
                  min={1}
                  max={100}
                  monospace
                  value={maxSubmissions}
                  onChange={(e) => onMaxSubmissionsChange(Number(e.target.value))}
                />

                {selectedOrg && selectedOrg.activeMemberCount >= 2 && (
                  <Select
                    id="dropbox-quorum"
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        <span>Team Approval</span>
                        <HelpTip
                          label="About Team Approval"
                          text="Requires a chosen number of team members to approve before an uploaded file can be opened."
                        />
                      </span>
                    }
                    value={quorumThreshold ?? ""}
                    onChange={(e) =>
                      onQuorumThresholdChange(
                        e.target.value ? Number(e.target.value) : null,
                      )
                    }
                    wrapperClassName="sm:col-span-2"
                  >
                    <option value="">
                      None (any 1 team member can open)
                    </option>
                    {Array.from(
                      {
                        length: Math.min(10, selectedOrg.activeMemberCount) - 1,
                      },
                      (_, i) => i + 2,
                    ).map((m) => (
                      <option key={m} value={m}>
                        {m} of {selectedOrg.activeMemberCount} team members must approve
                      </option>
                    ))}
                  </Select>
                )}

                {selectedOrg &&
                  (selectedOrg.role === "owner" ||
                    selectedOrg.role === "admin") && (
                    <div className="sm:col-span-4 flex items-center gap-2 rounded-md border border-border bg-canvas px-3.5 py-2.5">
                      <Checkbox
                        id="dropbox-listed-on-portal"
                        label="Show this request on your public firm portal (/p/[slug])"
                        checked={listedOnPortal}
                        onChange={(e) => onListedOnPortalChange(e.target.checked)}
                      />
                      <HelpTip
                        label="About firm portal listing"
                        text="Displays this File Request link on your organization's branded public intake directory."
                      />
                    </div>
                  )}

                <div className="sm:col-span-4 space-y-3 rounded-md border border-border bg-canvas p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-fg">
                        <span>Automatic Reminders</span>
                        <HelpTip
                          label="About Automatic Reminders"
                          text="Sends privacy-safe progress reminders only while required checklist items remain missing."
                        />
                      </p>
                      <p className="text-[11px] text-muted">
                        Sends privacy-safe count reminders only while required
                        items remain missing.
                      </p>
                    </div>
                    {limits.maxReminderCheckpoints === 1 && (
                      <Badge variant="neutral" size="sm">
                        Free: 1 checkpoint max
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    {CHASE_CHECKPOINT_OPTIONS.map((offsetHours) => {
                      const disabledForTtl =
                        ttlSeconds <
                        offsetHours * 3600 + MIN_REMINDER_LEAD_SECONDS;
                      const isChecked =
                        reminderOffsetsHours.includes(offsetHours);
                      const disabledForPlan =
                        !isChecked &&
                        reminderOffsetsHours.length >=
                          limits.maxReminderCheckpoints;
                      return (
                        <Checkbox
                          key={offsetHours}
                          label={`${offsetHours}h before expiry`}
                          checked={isChecked}
                          disabled={disabledForTtl || disabledForPlan}
                          onChange={() => onToggleReminderOffset(offsetHours)}
                        />
                      );
                    })}
                  </div>

                  {reminderOffsetsHours.length > 0 && (
                    <Input
                      id="dropbox-reminder-email"
                      type="email"
                      label="Client reminder email address"
                      autoComplete="email"
                      value={reminderEmail}
                      onChange={(e) => onReminderEmailChange(e.target.value)}
                      placeholder="client@example.com"
                      hint="Cleared automatically once all required items are uploaded, cancelled, or finished."
                    />
                  )}
                </div>

                <div className="sm:col-span-4 space-y-2 rounded-md border border-border bg-canvas p-3.5">
                  <Input
                    id="dropbox-rename-pattern"
                    type="text"
                    maxLength={80}
                    value={renamePattern}
                    onChange={(e) => onRenamePatternChange(e.target.value)}
                    label="Clean download rename pattern (optional, browser-only)"
                    placeholder="{matter}_{slot}_{date}_{index}"
                    error={
                      !renameValidation.ok ? renameValidation.error : undefined
                    }
                    hint="Applied locally when you decrypt downloads. Supported tokens: {matter}, {slot}, {dropbox}, {date}, {index}, {orig}. Avoid typing client names."
                    className="py-1.5 font-mono text-xs"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    {DEFAULT_RENAME_PATTERN_PRESETS.map((preset) => (
                      <button
                        key={preset.pattern}
                        type="button"
                        onClick={() => onRenamePatternChange(preset.pattern)}
                        className="cursor-pointer rounded border border-border bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-fg-secondary transition-colors hover:border-accent hover:text-fg"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sm:col-span-4 space-y-2.5 rounded-md border border-border bg-canvas p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-fg">
                      Questions for uploader (optional · max {MAX_INTAKE_FIELDS})
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={intakeDrafts.length >= MAX_INTAKE_FIELDS}
                      onClick={onAddIntakeDraft}
                      leftIcon={<PlusIcon className="h-3.5 w-3.5" />}
                    >
                      Add question
                    </Button>
                  </div>
                  {intakeDrafts.map((draft, idx) => (
                    <div
                      key={`intake-draft-${idx}`}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <Input
                        type="text"
                        maxLength={100}
                        value={draft.label}
                        onChange={(e) =>
                          onUpdateIntakeDraft(idx, { label: e.target.value })
                        }
                        placeholder={`Question #${idx + 1} (e.g., Company name)`}
                        aria-label={`Intake prompt label #${idx + 1}`}
                        wrapperClassName="min-w-48 flex-1"
                        className="py-1.5 text-xs"
                      />
                      <Select
                        value={draft.kind}
                        aria-label={`Intake field type #${idx + 1}`}
                        onChange={(e) =>
                          onUpdateIntakeDraft(idx, {
                            kind: e.target.value as "text" | "textarea",
                          })
                        }
                        className="w-auto py-1.5 text-xs"
                      >
                        <option value="text">Short text</option>
                        <option value="textarea">Multiline</option>
                      </Select>
                      <Checkbox
                        label="Required"
                        checked={draft.required}
                        onChange={(e) =>
                          onUpdateIntakeDraft(idx, { required: e.target.checked })
                        }
                        wrapperClassName="px-1"
                      />
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() => onRemoveIntakeDraft(idx)}
                      >
                        Remove
                      </Button>
                    </div>
                  ))}
                </div>

                <div className="sm:col-span-4">
                  <ChecklistSlotsBuilder
                    slots={checklistDrafts}
                    onAdd={onAddChecklistDraft}
                    onUpdate={onUpdateChecklistDraft}
                    onMove={onMoveChecklistDraft}
                    onRemove={onRemoveChecklistDraft}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-end sm:col-span-4 sm:justify-end">
            <Button
              type="submit"
              variant="primary"
              loading={isCreating}
              disabled={
                !title.trim() ||
                !renameValidation.ok ||
                (reminderOffsetsHours.length > 0 &&
                  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reminderEmail.trim()))
              }
            >
              {isCreating ? "Creating..." : "Create file request link"}
            </Button>
          </div>
        </form>

        {upgradeNotice && (
          <AlertBanner
            variant="warning"
            action={
              <Link
                href="/app/billing"
                className={buttonStyles({ variant: "primary", size: "sm" })}
              >
                View plans &amp; upgrade
              </Link>
            }
          >
            {upgradeNotice}
          </AlertBanner>
        )}
      </CardContent>
    </Card>
  );
}
