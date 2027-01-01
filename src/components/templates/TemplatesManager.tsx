"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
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
  CloseIcon,
  ConfirmModal,
  EmptyState,
  Input,
  PlusIcon,
  Select,
} from "@/components/ui";
import { MAX_INTAKE_FIELDS } from "@/lib/crypto";
import { ChecklistSlotsBuilder } from "@/components/dropbox/ChecklistSlotsBuilder";
import {
  type ChecklistSlotDraft,
  type DropboxIntakeDraft,
  normalizeChecklistDraftsToPayload,
} from "@/components/dropbox/types";
import { STARTER_TEMPLATE_PRESETS, type StarterTemplatePreset } from "@/lib/templates/presets";
import {
  TEMPLATE_CATEGORIES,
  TEMPLATE_TARGET_KINDS,
  type RequestTemplateItem,
  type TemplateCategory,
  type TemplateTargetKind,
} from "@/lib/templates/validation";

interface OrgScopeOption {
  readonly id: string;
  readonly name: string;
}

interface TemplatesManagerProps {
  readonly initialTemplates: readonly RequestTemplateItem[];
  readonly organizations: readonly OrgScopeOption[];
  readonly activeMatterId?: string;
  readonly defaultTargetKind?: TemplateTargetKind;
  readonly onTemplatesChanged?: (next: RequestTemplateItem[]) => void;
  readonly onUseTemplate?: (template: RequestTemplateItem) => void;
}

const TARGET_LABEL: Record<TemplateTargetKind, string> = {
  dropbox: "Dropbox",
  room: "Exchange Room",
  transfer: "Transfer",
};

const CATEGORY_LABEL: Record<TemplateCategory, string> = {
  general: "General",
  tax: "Tax",
  legal: "Legal",
  vendor: "Vendor",
  hr: "HR",
};

function formatTtlShort(seconds: number): string {
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 86400)}d`;
}

function buildTemplateLaunchHref(
  template: RequestTemplateItem,
  activeMatterId?: string,
): string {
  const basePath =
    template.target_kind === "dropbox"
      ? "/app/dropboxes"
      : template.target_kind === "room"
        ? "/app/rooms"
        : "/app/send";
  const params = new URLSearchParams();
  params.set("template", template.id);
  if (activeMatterId) {
    params.set("matter", activeMatterId);
  }
  return `${basePath}?${params.toString()}`;
}

export function TemplatesManager({
  initialTemplates,
  organizations,
  activeMatterId,
  defaultTargetKind = "dropbox",
  onTemplatesChanged,
  onUseTemplate,
}: TemplatesManagerProps) {
  const router = useRouter();
  const [templates, setTemplates] = useState<readonly RequestTemplateItem[]>(
    initialTemplates,
  );
  const [pendingDeleteTemplate, setPendingDeleteTemplate] =
    useState<RequestTemplateItem | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<TemplateCategory>("general");
  const [targetKind, setTargetKind] =
    useState<TemplateTargetKind>(defaultTargetKind);
  const [scopeOrgId, setScopeOrgId] = useState("");
  const [ttlSeconds, setTtlSeconds] = useState(86_400);
  const [requirePin, setRequirePin] = useState(false);
  const [burnAfterView, setBurnAfterView] = useState(false);
  const [requireAttestation, setRequireAttestation] = useState(false);
  const [requiredAttestationCount, setRequiredAttestationCount] = useState(1);
  const [watermarkPreview, setWatermarkPreview] = useState(false);
  const [maxSubmissions, setMaxSubmissions] = useState<number>(10);
  const [intakeDrafts, setIntakeDrafts] = useState<DropboxIntakeDraft[]>([]);
  const [checklistDrafts, setChecklistDrafts] = useState<ChecklistSlotDraft[]>(
    [],
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);

  function updateTemplates(next: RequestTemplateItem[]) {
    setTemplates(next);
    onTemplatesChanged?.(next);
  }

  async function handleCreateSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!name.trim() || busyKey) return;

    setBusyKey("create");
    setErrorMsg(null);
    setUpgradeNotice(null);

    try {
      const seenKeys = new Set<string>();
      const normalizedIntake =
        targetKind === "dropbox"
          ? intakeDrafts
              .map((draft, idx) => {
                const label = draft.label.trim();
                const slug = label
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "_")
                  .replace(/^_+|_+$/g, "")
                  .slice(0, 32);
                let key = slug || `field_${idx + 1}`;
                if (seenKeys.has(key)) {
                  key = `${key.slice(0, 34)}_${idx + 1}`;
                }
                seenKeys.add(key);
                return {
                  key,
                  label,
                  kind: draft.kind,
                  required: draft.required,
                };
              })
              .filter((f) => f.label.length > 0)
          : [];

      const normalizedChecklist =
        targetKind === "dropbox"
          ? normalizeChecklistDraftsToPayload(checklistDrafts)
          : [];

      const res = await fetch("/api/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          category,
          target_kind: targetKind,
          organization_id: scopeOrgId || null,
          default_ttl_seconds: ttlSeconds,
          require_pin: requirePin,
          burn_after_view:
            targetKind === "transfer" && !(requireAttestation && requiredAttestationCount > 1)
              ? burnAfterView
              : false,
          require_attestation:
            targetKind === "transfer" ? requireAttestation : false,
          required_attestation_count:
            targetKind === "transfer" && requireAttestation
              ? requiredAttestationCount
              : 1,
          watermark_preview:
            targetKind === "transfer" ? watermarkPreview : false,
          ...(targetKind === "transfer" &&
          burnAfterView &&
          !(requireAttestation && requiredAttestationCount > 1)
            ? { max_downloads: 1 }
            : targetKind === "transfer" &&
                requireAttestation &&
                requiredAttestationCount > 1
              ? { max_downloads: requiredAttestationCount }
              : {}),
          ...(targetKind === "dropbox"
            ? { max_submissions: Math.max(maxSubmissions, normalizedChecklist.length || 1) }
            : {}),
          ...(targetKind === "dropbox" && normalizedIntake.length > 0
            ? { intake_schema: normalizedIntake }
            : {}),
          ...(targetKind === "dropbox" && normalizedChecklist.length > 0
            ? { checklist_slots: normalizedChecklist }
            : {}),
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
        template?: RequestTemplateItem;
      } | null;

      if (res.status === 403 && payload?.error === "PLAN_UPGRADE_REQUIRED") {
        setUpgradeNotice(
          payload.message ??
            "Upgrade your Gateward plan to save additional request templates.",
        );
        return;
      }

      if (!res.ok || !payload?.template) {
        throw new Error(payload?.error ?? "Failed to create template.");
      }

      updateTemplates([payload.template, ...templates]);
      setName("");
      setIntakeDrafts([]);
      setChecklistDrafts([]);
      setRequiredAttestationCount(1);
      setWatermarkPreview(false);
      setShowCreateForm(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to create template.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleClonePreset(
    preset: StarterTemplatePreset,
    launchAfter = false,
  ) {
    if (busyKey) return;
    setBusyKey(
      launchAfter ? `preset-use-${preset.slug}` : `preset-${preset.slug}`,
    );
    setErrorMsg(null);
    setUpgradeNotice(null);

    try {
      const res = await fetch("/api/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: preset.name,
          category: preset.category,
          target_kind: preset.target_kind,
          organization_id: scopeOrgId || null,
          default_ttl_seconds: preset.default_ttl_seconds,
          require_pin: preset.require_pin,
          burn_after_view: preset.burn_after_view,
          ...(preset.require_attestation ? { require_attestation: true } : {}),
          ...(preset.required_attestation_count
            ? {
                required_attestation_count: preset.required_attestation_count,
              }
            : {}),
          ...(preset.watermark_preview ? { watermark_preview: true } : {}),
          ...(preset.max_downloads !== null
            ? { max_downloads: preset.max_downloads }
            : {}),
          ...(preset.max_submissions !== null
            ? { max_submissions: preset.max_submissions }
            : {}),
          ...(preset.intake_schema.length > 0
            ? { intake_schema: preset.intake_schema }
            : {}),
          ...(preset.checklist_slots.length > 0
            ? { checklist_slots: preset.checklist_slots }
            : {}),
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
        template?: RequestTemplateItem;
      } | null;

      if (res.status === 403 && payload?.error === "PLAN_UPGRADE_REQUIRED") {
        setUpgradeNotice(
          payload.message ??
            "Upgrade your Gateward plan to save additional request templates.",
        );
        return;
      }

      if (!res.ok || !payload?.template) {
        throw new Error(payload?.error ?? "Failed to save starter preset.");
      }

      const nextList = [payload.template, ...templates];
      updateTemplates(nextList);

      if (launchAfter) {
        if (onUseTemplate && payload.template.target_kind === defaultTargetKind) {
          onUseTemplate(payload.template);
        } else {
          router.push(buildTemplateLaunchHref(payload.template, activeMatterId));
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save starter preset.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteTemplate(id: string) {
    if (busyKey) return;
    setBusyKey(`delete-${id}`);
    setErrorMsg(null);

    try {
      const res = await fetch(`/api/templates/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(payload?.error ?? "Failed to delete template.");
      }
      updateTemplates(templates.filter((t) => t.id !== id));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to delete template.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-6">
      {errorMsg && (
        <AlertBanner variant="danger" onDismiss={() => setErrorMsg(null)}>
          {errorMsg}
        </AlertBanner>
      )}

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

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Saved Request Templates ({templates.length})</CardTitle>
              <CardDescription>
                Pre-configured intake fields, TTLs, and PIN defaults. Active
                organization security policies automatically override weaker
                template settings.
              </CardDescription>
            </div>
            <Button
              type="button"
              variant={showCreateForm ? "secondary" : "primary"}
              size="sm"
              leftIcon={
                showCreateForm ? undefined : <PlusIcon className="h-3.5 w-3.5" />
              }
              onClick={() => setShowCreateForm((prev) => !prev)}
            >
              {showCreateForm ? "Hide form" : "New Template"}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {showCreateForm && (
            <form
              onSubmit={(e) => void handleCreateSubmit(e)}
              className="space-y-4 rounded-md border border-border bg-surface-subtle p-4"
            >
              <div className="grid gap-4 sm:grid-cols-4">
                <Input
                  id="tpl-name"
                  label="Template Name"
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Annual Audit Intake"
                  wrapperClassName="sm:col-span-2"
                />

                <Select
                  id="tpl-category"
                  label="Category"
                  value={category}
                  onChange={(e) =>
                    setCategory(e.target.value as TemplateCategory)
                  }
                >
                  {TEMPLATE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_LABEL[cat]}
                    </option>
                  ))}
                </Select>

                <Select
                  id="tpl-kind"
                  label="Target Workflow"
                  value={targetKind}
                  onChange={(e) =>
                    setTargetKind(e.target.value as TemplateTargetKind)
                  }
                >
                  {TEMPLATE_TARGET_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {TARGET_LABEL[kind]}
                    </option>
                  ))}
                </Select>

                <Select
                  id="tpl-scope"
                  label="Scope"
                  value={scopeOrgId}
                  onChange={(e) => setScopeOrgId(e.target.value)}
                >
                  <option value="">Personal Template</option>
                  {organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      Team: {org.name}
                    </option>
                  ))}
                </Select>

                <Select
                  id="tpl-ttl"
                  label="Default Expiration"
                  value={ttlSeconds}
                  onChange={(e) => setTtlSeconds(Number(e.target.value))}
                >
                  <option value={3600}>1 hour</option>
                  <option value={86_400}>24 hours</option>
                  <option value={259_200}>3 days</option>
                  <option value={604_800}>7 days</option>
                  <option value={2_592_000}>30 days (Pro/Team)</option>
                </Select>

                {targetKind === "dropbox" && (
                  <Input
                    id="tpl-max-subs"
                    label="Default Max Submissions"
                    type="number"
                    min={1}
                    max={100}
                    value={maxSubmissions}
                    onChange={(e) => setMaxSubmissions(Number(e.target.value))}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4">
                {(targetKind === "room" || targetKind === "transfer") && (
                  <Checkbox
                    label="Require 2FA PIN by default"
                    checked={requirePin}
                    onChange={(e) => setRequirePin(e.target.checked)}
                  />
                )}
                {targetKind === "transfer" && (
                  <>
                    <Checkbox
                      label="Delete after viewing (1 open max)"
                      checked={burnAfterView}
                      disabled={requireAttestation && requiredAttestationCount > 1}
                      onChange={(e) => setBurnAfterView(e.target.checked)}
                    />
                    <Checkbox
                      label="Require Sign-Off Receipt"
                      checked={requireAttestation}
                      onChange={(e) => {
                        setRequireAttestation(e.target.checked);
                        if (!e.target.checked) {
                          setRequiredAttestationCount(1);
                        }
                      }}
                    />
                    {requireAttestation && (
                      <Select
                        id="tpl-required-attestations"
                        label="Required confirmations"
                        value={requiredAttestationCount}
                        onChange={(e) => {
                          const count = Number(e.target.value);
                          setRequiredAttestationCount(count);
                          if (count > 1) {
                            setBurnAfterView(false);
                          }
                        }}
                        className="w-auto py-1.5 text-xs"
                      >
                        <option value={1}>1 signer (single confirmation)</option>
                        <option value={2}>2 signers (sequential chain)</option>
                        <option value={3}>3 signers (sequential chain)</option>
                        <option value={4}>4 signers (sequential chain)</option>
                        <option value={5}>5 signers (sequential chain)</option>
                      </Select>
                    )}
                    <Checkbox
                      label="Watermark RAM previews"
                      checked={watermarkPreview}
                      onChange={(e) => setWatermarkPreview(e.target.checked)}
                    />
                  </>
                )}
              </div>

              {targetKind === "dropbox" && (
                <div className="space-y-2.5 rounded-md border border-border bg-elevated p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted">
                      Intake questions (max {MAX_INTAKE_FIELDS})
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={intakeDrafts.length >= MAX_INTAKE_FIELDS}
                      onClick={() =>
                        setIntakeDrafts((prev) => [
                          ...prev,
                          { label: "", kind: "text", required: false },
                        ])
                      }
                    >
                      + Add Prompt
                    </Button>
                  </div>
                  {intakeDrafts.map((draft, idx) => (
                    <div
                      key={`tpl-intake-${idx}`}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <Input
                        type="text"
                        maxLength={100}
                        value={draft.label}
                        onChange={(e) =>
                          setIntakeDrafts((prev) =>
                            prev.map((d, i) =>
                              i === idx ? { ...d, label: e.target.value } : d,
                            ),
                          )
                        }
                        placeholder={`Prompt #${idx + 1} label`}
                        aria-label={`Intake question #${idx + 1} label`}
                        wrapperClassName="min-w-44 flex-1"
                        className="py-1.5 text-xs"
                      />
                      <Select
                        value={draft.kind}
                        aria-label={`Intake field type #${idx + 1}`}
                        onChange={(e) =>
                          setIntakeDrafts((prev) =>
                            prev.map((d, i) =>
                              i === idx
                                ? {
                                    ...d,
                                    kind: e.target.value as "text" | "textarea",
                                  }
                                : d,
                            ),
                          )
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
                          setIntakeDrafts((prev) =>
                            prev.map((d, i) =>
                              i === idx
                                ? { ...d, required: e.target.checked }
                                : d,
                            ),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() =>
                          setIntakeDrafts((prev) =>
                            prev.filter((_, i) => i !== idx),
                          )
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  ))}

                  <ChecklistSlotsBuilder
                    slots={checklistDrafts}
                    onAdd={() =>
                      setChecklistDrafts((prev) => [
                        ...prev,
                        {
                          label: "",
                          description: "",
                          instructions: "",
                          acceptedExtensionsInput: "",
                          strictExtensions: false,
                          renamePattern: "",
                          required: true,
                        },
                      ])
                    }
                    onUpdate={(idx, patch) =>
                      setChecklistDrafts((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
                      )
                    }
                    onMove={(idx, delta) =>
                      setChecklistDrafts((prev) => {
                        const target = idx + delta;
                        if (target < 0 || target >= prev.length) return prev;
                        const next = [...prev];
                        const [moved] = next.splice(idx, 1);
                        if (moved) next.splice(target, 0, moved);
                        return next;
                      })
                    }
                    onRemove={(idx) =>
                      setChecklistDrafts((prev) =>
                        prev.filter((_, i) => i !== idx),
                      )
                    }
                  />
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={busyKey === "create"}
                  disabled={!name.trim()}
                >
                  Save Template
                </Button>
              </div>
            </form>
          )}

          {templates.length === 0 ? (
            <EmptyState
              title="No saved templates yet"
              description="Create a custom template above or clone one of the starter blueprints below."
            />
          ) : (
            <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-2">
              {templates.map((tpl) => {
                const launchHref = buildTemplateLaunchHref(tpl, activeMatterId);
                return (
                  <div
                    key={tpl.id}
                    className="flex flex-col justify-between gap-3 bg-surface p-4 transition-colors hover:bg-canvas/70"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-fg">
                          {tpl.name}
                        </span>
                        <Badge variant="accent" size="sm">
                          {TARGET_LABEL[tpl.target_kind]}
                        </Badge>
                        <Badge variant="neutral" size="sm">
                          {CATEGORY_LABEL[tpl.category]}
                        </Badge>
                        {tpl.organization_name && (
                          <Badge variant="neutral" size="sm">
                            {tpl.organization_name}
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs tabular-nums text-muted">
                        <span>Expires in {formatTtlShort(tpl.default_ttl_seconds)}</span>
                        {tpl.require_pin && <span>· PIN</span>}
                        {tpl.burn_after_view && <span>· Delete after viewing</span>}
                        {tpl.watermark_preview && <span>· Watermarked preview</span>}
                        {tpl.intake_schema && tpl.intake_schema.length > 0 && (
                          <span>· {tpl.intake_schema.length} intake prompts</span>
                        )}
                        {tpl.checklist_slots && tpl.checklist_slots.length > 0 && (
                          <span>· {tpl.checklist_slots.length} checklist slots</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {onUseTemplate && tpl.target_kind === defaultTargetKind ? (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => onUseTemplate(tpl)}
                        >
                          Apply Template
                        </Button>
                      ) : (
                        <Link
                          href={launchHref}
                          className={buttonStyles({
                            variant: "primary",
                            size: "sm",
                          })}
                        >
                          Use Template
                        </Link>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busyKey === `delete-${tpl.id}`}
                        leftIcon={<CloseIcon className="h-3.5 w-3.5" />}
                        onClick={() => setPendingDeleteTemplate(tpl)}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>One-click starter template packs</CardTitle>
          <CardDescription>
            Launch pre-built tax, legal, vendor, and credential workflows with
            guided client instructions, file format hints, and browser-only
            auto-rename rules in 10 seconds.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-2">
            {STARTER_TEMPLATE_PRESETS.map((preset) => {
              const alreadySaved = templates.some(
                (t) =>
                  t.name === preset.name &&
                  t.target_kind === preset.target_kind,
              );
              const hasFormatHints = preset.checklist_slots.some(
                (s) => s.accepted_extensions && s.accepted_extensions.length > 0,
              );
              const hasAutoRename = preset.checklist_slots.some(
                (s) => Boolean(s.rename_pattern),
              );

              return (
                <div
                  key={preset.slug}
                  className="flex flex-col justify-between gap-3 bg-surface p-4 transition-colors hover:bg-canvas/70"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-fg">
                        {preset.name}
                      </span>
                      <Badge variant="accent" size="sm">
                        {TARGET_LABEL[preset.target_kind]}
                      </Badge>
                      <Badge variant="neutral" size="sm">
                        {CATEGORY_LABEL[preset.category]}
                      </Badge>
                      {alreadySaved && (
                        <Badge variant="success" size="sm">
                          In library
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-fg-secondary">
                      {preset.description}
                    </p>
                    <div className="flex flex-wrap gap-1.5 text-[11px] text-muted">
                      <span>Expires in {formatTtlShort(preset.default_ttl_seconds)}</span>
                      {preset.require_pin && <span>· PIN required</span>}
                      {preset.burn_after_view && <span>· Delete after viewing</span>}
                      {preset.watermark_preview && (
                        <span>· Watermarked preview</span>
                      )}
                      {preset.checklist_slots.length > 0 && (
                        <span>
                          · {preset.checklist_slots.length} guided slots
                        </span>
                      )}
                      {hasFormatHints && <span>· Format hints</span>}
                      {hasAutoRename && <span>· Auto-rename</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={busyKey === `preset-${preset.slug}`}
                      disabled={busyKey !== null}
                      onClick={() => void handleClonePreset(preset, false)}
                    >
                      Add to Library
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      loading={busyKey === `preset-use-${preset.slug}`}
                      disabled={busyKey !== null}
                      onClick={() => void handleClonePreset(preset, true)}
                    >
                      Add &amp; Use
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
      <ConfirmModal
        isOpen={Boolean(pendingDeleteTemplate)}
        onClose={() => {
          if (!busyKey?.startsWith("delete-")) setPendingDeleteTemplate(null);
        }}
        eyebrow="Delete template"
        title={
          pendingDeleteTemplate
            ? `Delete template "${pendingDeleteTemplate.name}"?`
            : "Delete request template?"
        }
        description="Existing transfers, File Requests, and Client Rooms created from this template will remain active."
        confirmLabel="Delete template"
        loading={Boolean(
          pendingDeleteTemplate &&
            busyKey === `delete-${pendingDeleteTemplate.id}`,
        )}
        loadingLabel="Deleting..."
        onConfirm={async () => {
          if (!pendingDeleteTemplate) return;
          const id = pendingDeleteTemplate.id;
          await handleDeleteTemplate(id);
          setPendingDeleteTemplate(null);
        }}
      />
    </div>
  );
}
