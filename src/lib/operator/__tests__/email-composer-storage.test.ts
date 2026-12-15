import { describe, expect, it } from "vitest";
import {
  BUILT_IN_ANNOUNCEMENT_TEMPLATES,
  clearWorkingProgress,
  deleteSavedDraft,
  deleteSavedTemplate,
  loadSavedDrafts,
  loadSavedTemplates,
  loadWorkingProgress,
  MAX_SAVED_EMAIL_DRAFTS,
  saveWorkingProgress,
  SENTINEL_EMAIL_DRAFTS_STORAGE_KEY,
  SENTINEL_EMAIL_PROGRESS_STORAGE_KEY,
  SENTINEL_EMAIL_TEMPLATES_STORAGE_KEY,
  upsertSavedDraft,
  upsertSavedTemplate,
  type OperatorEmailSavedDraft,
  type OperatorEmailTemplate,
} from "@/lib/operator/email-composer-storage";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("Sentinel email composer storage helpers", () => {
  it("persists, restores, and clears working progress across refreshes", () => {
    const storage = createMemoryStorage();
    expect(loadWorkingProgress(storage)).toBeNull();

    const ok = saveWorkingProgress(
      {
        audience: "selected",
        category: "product_update",
        subject: "Tax season checklist update",
        heading: "New client checklist tools",
        body: "Hello CPAs,\n\nWe shipped an update.",
        ctaLabel: "Open Gateward",
        ctaUrl: "https://gateward.dev/app",
        selectedUsers: [
          {
            id: "u-1",
            email: "cpa@example.com",
            effective_plan_tier: "free",
            email_verified_at: "2026-12-01T00:00:00.000Z",
            suspended_at: null,
          },
        ],
        activeDraftId: "draft-1",
        updatedAt: "2026-12-15T12:00:00.000Z",
      },
      storage,
    );

    expect(ok).toBe(true);
    const restored = loadWorkingProgress(storage);
    expect(restored?.subject).toBe("Tax season checklist update");
    expect(restored?.audience).toBe("selected");
    expect(restored?.selectedUsers).toHaveLength(1);
    expect(restored?.activeDraftId).toBe("draft-1");

    clearWorkingProgress(storage);
    expect(loadWorkingProgress(storage)).toBeNull();
  });

  it("recovers safely from corrupted JSON in storage", () => {
    const storage = createMemoryStorage();
    storage.setItem(SENTINEL_EMAIL_PROGRESS_STORAGE_KEY, "{not-valid-json");
    storage.setItem(SENTINEL_EMAIL_DRAFTS_STORAGE_KEY, "bad-json");
    storage.setItem(SENTINEL_EMAIL_TEMPLATES_STORAGE_KEY, "123");

    expect(loadWorkingProgress(storage)).toBeNull();
    expect(loadSavedDrafts(storage)).toEqual([]);
    expect(loadSavedTemplates(storage)).toEqual([]);
  });

  it("upserts, updates, caps, and deletes saved drafts", () => {
    const storage = createMemoryStorage();
    let drafts: OperatorEmailSavedDraft[] = [];

    for (let i = 0; i < MAX_SAVED_EMAIL_DRAFTS + 5; i += 1) {
      drafts = upsertSavedDraft(
        drafts,
        {
          id: `draft-${i}`,
          name: `Draft ${i}`,
          audience: "verified_only",
          category: "announcement",
          subject: `Subject ${i}`,
          heading: "",
          body: `Body ${i}`,
          ctaLabel: "",
          ctaUrl: "",
          selectedUsers: [],
          updatedAt: "2026-12-15T12:00:00.000Z",
        },
        storage,
      );
    }

    expect(drafts).toHaveLength(MAX_SAVED_EMAIL_DRAFTS);
    expect(loadSavedDrafts(storage)).toHaveLength(MAX_SAVED_EMAIL_DRAFTS);

    drafts = upsertSavedDraft(
      drafts,
      {
        ...drafts[1]!,
        subject: "Updated subject",
      },
      storage,
    );
    expect(drafts[0]?.subject).toBe("Updated subject");

    drafts = deleteSavedDraft(drafts, drafts[0]!.id, storage);
    expect(drafts).toHaveLength(MAX_SAVED_EMAIL_DRAFTS - 1);
  });

  it("upserts, updates, deletes custom templates and includes starter templates", () => {
    const storage = createMemoryStorage();
    expect(BUILT_IN_ANNOUNCEMENT_TEMPLATES.length).toBeGreaterThanOrEqual(3);

    const tpl: OperatorEmailTemplate = {
      id: "tpl-1",
      name: "CPA Weekly Update",
      category: "product_update",
      subject: "Weekly Gateward Update",
      heading: "Weekly notes",
      body: "Here is what shipped this week.",
      ctaLabel: "Open App",
      ctaUrl: "https://gateward.dev/app",
      updatedAt: "2026-12-15T12:00:00.000Z",
    };

    let templates = upsertSavedTemplate([], tpl, storage);
    expect(loadSavedTemplates(storage)).toHaveLength(1);

    templates = upsertSavedTemplate(
      templates,
      { ...tpl, name: "CPA Monthly Digest" },
      storage,
    );
    expect(templates).toHaveLength(1);
    expect(templates[0]?.name).toBe("CPA Monthly Digest");

    templates = deleteSavedTemplate(templates, "tpl-1", storage);
    expect(templates).toEqual([]);
    expect(loadSavedTemplates(storage)).toEqual([]);
  });
});
