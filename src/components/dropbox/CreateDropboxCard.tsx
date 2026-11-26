"use client";

import Link from "next/link";
import type { FormEvent } from "react";
import {
  AlertBanner,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  PlusIcon,
  Select,
} from "@/components/ui";
import { MAX_INTAKE_FIELDS } from "@/lib/crypto";
import type { PlanLimits } from "@/lib/entitlements/plans";
import type { MatterListItem } from "@/lib/matters/validation";
import type { ActiveOrgOption } from "@/lib/orgs/validation";
import type { RequestTemplateItem } from "@/lib/templates/validation";
import { ChecklistSlotsBuilder } from "@/components/dropbox/ChecklistSlotsBuilder";
import {
  SIZE_OPTIONS,
  TTL_OPTIONS,
  type ChecklistSlotDraft,
  type DropboxIntakeDraft,
} from "@/components/dropbox/types";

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
  reminderOffsetHours: "" | "6" | "24";
  onReminderOffsetHoursChange: (value: "" | "6" | "24") => void;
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
  reminderOffsetHours,
  onReminderOffsetHoursChange,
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
  onSubmit,
}: CreateDropboxCardProps) {
  return (
    <Card>
      <CardHeader>
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Request a File
        </p>
        <CardTitle>Create Inbound Encrypted Dropbox</CardTitle>
        <CardDescription>
          Share a <span className="font-mono">/u/[id]</span> link so clients
          can upload files encrypted directly to your X25519 public key without
          creating an account.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {policyClampedNotice && (
          <AlertBanner variant="info">{policyClampedNotice}</AlertBanner>
        )}
        <form
          onSubmit={onSubmit}
          className="grid gap-4 sm:grid-cols-4"
        >
          {templates.length > 0 && (
            <Select
              id="dropbox-template"
              label="Apply Request Template (Optional)"
              value={selectedTemplateId}
              onChange={(e) => onTemplateSelect(e.target.value)}
              wrapperClassName="sm:col-span-2"
            >
              <option value="">No template (custom dropbox)</option>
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
              label="Attach to Client Matter (Optional)"
              value={selectedMatterId}
              onChange={(e) => onMatterChange(e.target.value)}
              wrapperClassName={templates.length > 0 ? "sm:col-span-2" : "sm:col-span-4"}
            >
              <option value="">Standalone Dropbox (No Matter)</option>
              {matterOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </Select>
          )}

          <Input
            id="dropbox-title"
            label="Neutral Title (shown to uploader)"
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
              label="Ownership & Key Scope"
              value={scopeOrgId}
              onChange={(e) => onScopeOrgChange(e.target.value)}
              wrapperClassName="sm:col-span-2"
            >
              <option value="">Personal Dropbox (Your X25519 key only)</option>
              {activeOrganizations.map((org) => (
                <option key={org.id} value={org.id}>
                  Team: {org.name} ({org.activeMemberCount} active{" "}
                  {org.activeMemberCount === 1 ? "key" : "keys"})
                </option>
              ))}
            </Select>
          )}

          <Select
            id="dropbox-size"
            label="Max File Size"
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
                  {lockedByPlan ? " — Pro/Team" : ""}
                </option>
              );
            })}
          </Select>

          <Select
            id="dropbox-ttl"
            label="Link Expiration"
            value={ttlSeconds}
            onChange={(e) => onTtlSecondsChange(Number(e.target.value))}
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
                    ? " — Pro/Team"
                    : lockedByPolicy
                      ? " — Org Policy"
                      : ""}
                </option>
              );
            })}
          </Select>

          <Input
            id="dropbox-max-subs"
            label="Max Submissions"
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
              label="Quorum Threshold (Shamir M-of-N)"
              value={quorumThreshold ?? ""}
              onChange={(e) =>
                onQuorumThresholdChange(
                  e.target.value ? Number(e.target.value) : null,
                )
              }
              wrapperClassName="sm:col-span-2"
            >
              <option value="">
                None (Any 1 active member can decrypt)
              </option>
              {Array.from(
                { length: Math.min(10, selectedOrg.activeMemberCount) - 1 },
                (_, i) => i + 2,
              ).map((m) => (
                <option key={m} value={m}>
                  {m}-of-{selectedOrg.activeMemberCount} Quorum Required
                </option>
              ))}
            </Select>
          )}

          {selectedOrg &&
            (selectedOrg.role === "owner" || selectedOrg.role === "admin") && (
              <div className="sm:col-span-4 rounded-md border border-border bg-canvas px-3.5 py-2.5">
                <Checkbox
                  id="dropbox-listed-on-portal"
                  label="List this dropbox on the public Firm Portal (/p/[slug])"
                  checked={listedOnPortal}
                  onChange={(e) => onListedOnPortalChange(e.target.checked)}
                />
              </div>
            )}

          <div className="grid gap-4 sm:col-span-4 sm:grid-cols-2 rounded-md border border-border bg-canvas p-3.5">
            <Select
              id="dropbox-reminder-offset"
              label="Expiry & unsubmitted reminder (optional)"
              disabled={ttlSeconds <= 6 * 3600}
              value={reminderOffsetHours}
              onChange={(e) => {
                const val = e.target.value as "" | "6" | "24";
                onReminderOffsetHoursChange(val);
                if (!val) {
                  onReminderEmailChange("");
                }
              }}
            >
              <option value="">Off</option>
              <option value="6" disabled={ttlSeconds <= 6 * 3600}>
                6 hours before expiry (if 0 submissions)
              </option>
              <option value="24" disabled={ttlSeconds <= 24 * 3600}>
                24 hours before expiry (if 0 submissions)
              </option>
            </Select>

            {reminderOffsetHours !== "" && (
              <Input
                id="dropbox-reminder-email"
                type="email"
                label="Reminder email address"
                autoComplete="email"
                value={reminderEmail}
                onChange={(e) => onReminderEmailChange(e.target.value)}
                placeholder="client@example.com"
                hint="Scrubbed automatically once sent or when submitted."
              />
            )}
          </div>

          <div className="sm:col-span-4 space-y-2.5 rounded-md border border-border bg-canvas p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs text-muted uppercase">
                Structured Intake Prompts (Optional · Zero-Knowledge · Max{" "}
                {MAX_INTAKE_FIELDS})
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={intakeDrafts.length >= MAX_INTAKE_FIELDS}
                onClick={onAddIntakeDraft}
                leftIcon={<PlusIcon className="h-3.5 w-3.5" />}
              >
                + Add Field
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
                  placeholder={`Prompt label #${idx + 1} (e.g., Company Name)`}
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

          <div className="flex items-end sm:col-span-4 sm:justify-end">
            <Button
              type="submit"
              variant="primary"
              loading={isCreating}
              disabled={
                !title.trim() ||
                (reminderOffsetHours !== "" &&
                  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reminderEmail.trim()))
              }
            >
              {isCreating ? "Creating..." : "Create Dropbox Link"}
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
                View Plans &amp; Upgrade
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
