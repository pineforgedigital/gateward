import type {
  OperatorAnnouncementCategory,
  OperatorEmailAudience,
} from "@/lib/operator/validation";

export const SENTINEL_EMAIL_PROGRESS_STORAGE_KEY =
  "gateward:sentinel:email-progress:v1";
export const SENTINEL_EMAIL_DRAFTS_STORAGE_KEY =
  "gateward:sentinel:email-drafts:v1";
export const SENTINEL_EMAIL_TEMPLATES_STORAGE_KEY =
  "gateward:sentinel:email-templates:v1";

export const MAX_SAVED_EMAIL_DRAFTS = 50;
export const MAX_SAVED_EMAIL_TEMPLATES = 50;

export interface OperatorEmailSelectedUser {
  readonly id: string;
  readonly email: string;
  readonly effective_plan_tier: "free" | "pro" | "team";
  readonly email_verified_at: string | null;
  readonly suspended_at: string | null;
}

export interface OperatorEmailComposerFields {
  readonly audience: OperatorEmailAudience;
  readonly category: OperatorAnnouncementCategory;
  readonly subject: string;
  readonly heading: string;
  readonly body: string;
  readonly ctaLabel: string;
  readonly ctaUrl: string;
}

export interface OperatorEmailWorkingProgress extends OperatorEmailComposerFields {
  readonly selectedUsers: readonly OperatorEmailSelectedUser[];
  readonly activeDraftId: string | null;
  readonly updatedAt: string;
}

export interface OperatorEmailSavedDraft extends OperatorEmailComposerFields {
  readonly id: string;
  readonly name: string;
  readonly selectedUsers: readonly OperatorEmailSelectedUser[];
  readonly updatedAt: string;
}

export interface OperatorEmailTemplate {
  readonly id: string;
  readonly name: string;
  readonly category: OperatorAnnouncementCategory;
  readonly subject: string;
  readonly heading: string;
  readonly body: string;
  readonly ctaLabel: string;
  readonly ctaUrl: string;
  readonly updatedAt: string;
}

export const BUILT_IN_ANNOUNCEMENT_TEMPLATES: readonly OperatorEmailTemplate[] = [
  {
    id: "starter-product-update",
    name: "Product update (Open Beta)",
    category: "product_update",
    subject: "New improvements live in Gateward",
    heading: "What's new in Gateward Open Beta",
    body: "Hi there,\n\nWe just shipped a round of updates across your Gateward workspace to make sharing and collecting private files even smoother.\n\nReply or share your thoughts using the Beta Feedback card inside your workspace anytime.",
    ctaLabel: "Open Workspace",
    ctaUrl: "https://gateward.dev/app",
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
  {
    id: "starter-scheduled-maintenance",
    name: "Scheduled maintenance notice",
    category: "maintenance",
    subject: "Scheduled Gateward maintenance window",
    heading: "Brief scheduled maintenance notice",
    body: "Hi everyone,\n\nGateward will undergo brief scheduled maintenance to upgrade our infrastructure. Active encrypted transfers and links remain safely preserved during this window.\n\nCheck system status anytime at gateward.dev/status.",
    ctaLabel: "View System Status",
    ctaUrl: "https://gateward.dev/status",
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
  {
    id: "starter-beta-checkin",
    name: "Open Beta tester check-in",
    category: "announcement",
    subject: "Quick check-in from Gateward Open Beta",
    heading: "How is Gateward working for you so far?",
    body: "Hi there,\n\nThanks for trying out Gateward during Free Open Beta. All files and messages remain encrypted inside your browser before leaving your device.\n\nIf anything feels confusing or you need a specific workflow, drop us a quick note using the Beta Feedback form.",
    ctaLabel: "Share Beta Feedback",
    ctaUrl: "https://gateward.dev/feedback",
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
];

function resolveStorage(customStorage?: Storage | null): Storage | null {
  if (customStorage !== undefined) {
    return customStorage;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function asAudience(value: unknown): OperatorEmailAudience {
  if (
    value === "all_active" ||
    value === "verified_only" ||
    value === "beta_users" ||
    value === "feedback_submitters" ||
    value === "selected"
  ) {
    return value;
  }
  return "verified_only";
}

function asCategory(value: unknown): OperatorAnnouncementCategory {
  if (
    value === "announcement" ||
    value === "product_update" ||
    value === "maintenance" ||
    value === "security"
  ) {
    return value;
  }
  return "announcement";
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function sanitizeSelectedUsers(
  raw: unknown,
): readonly OperatorEmailSelectedUser[] {
  if (!Array.isArray(raw)) return [];
  const results: OperatorEmailSelectedUser[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = asString(obj.id).trim();
    const email = asString(obj.email).trim();
    if (!id || !email || seenIds.has(id)) continue;
    seenIds.add(id);
    const tierRaw = obj.effective_plan_tier;
    const effective_plan_tier =
      tierRaw === "pro" || tierRaw === "team" ? tierRaw : "free";
    results.push({
      id,
      email,
      effective_plan_tier,
      email_verified_at:
        typeof obj.email_verified_at === "string" ? obj.email_verified_at : null,
      suspended_at:
        typeof obj.suspended_at === "string" ? obj.suspended_at : null,
    });
    if (results.length >= 200) break;
  }
  return results;
}

export function createClientItemId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadWorkingProgress(
  customStorage?: Storage | null,
): OperatorEmailWorkingProgress | null {
  const storage = resolveStorage(customStorage);
  if (!storage) return null;
  try {
    const raw = storage.getItem(SENTINEL_EMAIL_PROGRESS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    return {
      audience: asAudience(obj.audience),
      category: asCategory(obj.category),
      subject: asString(obj.subject),
      heading: asString(obj.heading),
      body: asString(obj.body),
      ctaLabel: asString(obj.ctaLabel),
      ctaUrl: asString(obj.ctaUrl),
      selectedUsers: sanitizeSelectedUsers(obj.selectedUsers),
      activeDraftId:
        typeof obj.activeDraftId === "string" && obj.activeDraftId.trim()
          ? obj.activeDraftId.trim()
          : null,
      updatedAt:
        typeof obj.updatedAt === "string" && obj.updatedAt.trim()
          ? obj.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveWorkingProgress(
  progress: OperatorEmailWorkingProgress,
  customStorage?: Storage | null,
): boolean {
  const storage = resolveStorage(customStorage);
  if (!storage) return false;
  try {
    storage.setItem(
      SENTINEL_EMAIL_PROGRESS_STORAGE_KEY,
      JSON.stringify(progress),
    );
    return true;
  } catch {
    return false;
  }
}

export function clearWorkingProgress(customStorage?: Storage | null): void {
  const storage = resolveStorage(customStorage);
  if (!storage) return;
  try {
    storage.removeItem(SENTINEL_EMAIL_PROGRESS_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function loadSavedDrafts(
  customStorage?: Storage | null,
): OperatorEmailSavedDraft[] {
  const storage = resolveStorage(customStorage);
  if (!storage) return [];
  try {
    const raw = storage.getItem(SENTINEL_EMAIL_DRAFTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const drafts: OperatorEmailSavedDraft[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const id = asString(obj.id).trim();
      if (!id) continue;
      const subject = asString(obj.subject);
      const name = asString(obj.name).trim() || subject.trim() || "Untitled draft";
      drafts.push({
        id,
        name,
        audience: asAudience(obj.audience),
        category: asCategory(obj.category),
        subject,
        heading: asString(obj.heading),
        body: asString(obj.body),
        ctaLabel: asString(obj.ctaLabel),
        ctaUrl: asString(obj.ctaUrl),
        selectedUsers: sanitizeSelectedUsers(obj.selectedUsers),
        updatedAt:
          typeof obj.updatedAt === "string" && obj.updatedAt.trim()
            ? obj.updatedAt
            : new Date().toISOString(),
      });
      if (drafts.length >= MAX_SAVED_EMAIL_DRAFTS) break;
    }
    return drafts;
  } catch {
    return [];
  }
}

export function saveSavedDrafts(
  drafts: readonly OperatorEmailSavedDraft[],
  customStorage?: Storage | null,
): OperatorEmailSavedDraft[] {
  const bounded = drafts.slice(0, MAX_SAVED_EMAIL_DRAFTS);
  const storage = resolveStorage(customStorage);
  if (storage) {
    try {
      storage.setItem(
        SENTINEL_EMAIL_DRAFTS_STORAGE_KEY,
        JSON.stringify(bounded),
      );
    } catch {
      // Ignore quota failures cleanly
    }
  }
  return bounded;
}

export function upsertSavedDraft(
  existing: readonly OperatorEmailSavedDraft[],
  draft: OperatorEmailSavedDraft,
  customStorage?: Storage | null,
): OperatorEmailSavedDraft[] {
  const filtered = existing.filter((d) => d.id !== draft.id);
  const next = [draft, ...filtered].slice(0, MAX_SAVED_EMAIL_DRAFTS);
  return saveSavedDrafts(next, customStorage);
}

export function deleteSavedDraft(
  existing: readonly OperatorEmailSavedDraft[],
  draftId: string,
  customStorage?: Storage | null,
): OperatorEmailSavedDraft[] {
  const next = existing.filter((d) => d.id !== draftId);
  return saveSavedDrafts(next, customStorage);
}

export function loadSavedTemplates(
  customStorage?: Storage | null,
): OperatorEmailTemplate[] {
  const storage = resolveStorage(customStorage);
  if (!storage) return [];
  try {
    const raw = storage.getItem(SENTINEL_EMAIL_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const templates: OperatorEmailTemplate[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const id = asString(obj.id).trim();
      const name = asString(obj.name).trim();
      if (!id || !name) continue;
      templates.push({
        id,
        name,
        category: asCategory(obj.category),
        subject: asString(obj.subject),
        heading: asString(obj.heading),
        body: asString(obj.body),
        ctaLabel: asString(obj.ctaLabel),
        ctaUrl: asString(obj.ctaUrl),
        updatedAt:
          typeof obj.updatedAt === "string" && obj.updatedAt.trim()
            ? obj.updatedAt
            : new Date().toISOString(),
      });
      if (templates.length >= MAX_SAVED_EMAIL_TEMPLATES) break;
    }
    return templates;
  } catch {
    return [];
  }
}

export function saveSavedTemplates(
  templates: readonly OperatorEmailTemplate[],
  customStorage?: Storage | null,
): OperatorEmailTemplate[] {
  const bounded = templates.slice(0, MAX_SAVED_EMAIL_TEMPLATES);
  const storage = resolveStorage(customStorage);
  if (storage) {
    try {
      storage.setItem(
        SENTINEL_EMAIL_TEMPLATES_STORAGE_KEY,
        JSON.stringify(bounded),
      );
    } catch {
      // Ignore quota failures cleanly
    }
  }
  return bounded;
}

export function upsertSavedTemplate(
  existing: readonly OperatorEmailTemplate[],
  template: OperatorEmailTemplate,
  customStorage?: Storage | null,
): OperatorEmailTemplate[] {
  const filtered = existing.filter((t) => t.id !== template.id);
  const next = [template, ...filtered].slice(0, MAX_SAVED_EMAIL_TEMPLATES);
  return saveSavedTemplates(next, customStorage);
}

export function deleteSavedTemplate(
  existing: readonly OperatorEmailTemplate[],
  templateId: string,
  customStorage?: Storage | null,
): OperatorEmailTemplate[] {
  const next = existing.filter((t) => t.id !== templateId);
  return saveSavedTemplates(next, customStorage);
}
