"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { redirectIfOperatorUnlockRequired } from "@/components/operator/operator-fetch";
import { OperatorStepUpModal } from "@/components/operator/OperatorStepUpModal";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  GatewardLogo,
  Input,
  MailIcon,
  Modal,
  SectionHeader,
  Select,
  Tabs,
  Textarea,
  useToast,
  type TabItem,
} from "@/components/ui";
import type {
  OperatorEmailBroadcastOverview,
  OperatorEmailDiagnostics,
  OperatorEmailDispatchResult,
} from "@/lib/operator/announcements";
import {
  BUILT_IN_ANNOUNCEMENT_TEMPLATES,
  clearWorkingProgress,
  createClientItemId,
  deleteSavedDraft,
  deleteSavedTemplate,
  loadSavedDrafts,
  loadSavedTemplates,
  loadWorkingProgress,
  saveWorkingProgress,
  upsertSavedDraft,
  upsertSavedTemplate,
  type OperatorEmailSavedDraft,
  type OperatorEmailSelectedUser,
  type OperatorEmailTemplate,
  type OperatorEmailWorkingProgress,
} from "@/lib/operator/email-composer-storage";
import { formatShortTimestamp } from "@/lib/operator/format";
import type {
  OperatorUsersListResult,
  OperatorUserSummary,
} from "@/lib/operator/service";
import type {
  OperatorAnnouncementCategory,
  OperatorEmailAudience,
} from "@/lib/operator/validation";

interface OperatorEmailConsoleProps {
  operatorEmail: string;
  initialOverview: OperatorEmailBroadcastOverview;
  initialUsers: OperatorUsersListResult;
}

const CATEGORY_LABELS: Readonly<
  Record<OperatorAnnouncementCategory, string>
> = {
  announcement: "Gateward announcement",
  product_update: "Product update",
  maintenance: "Maintenance notice",
  security: "Security advisory",
};

const AUDIENCE_LABELS: Readonly<Record<OperatorEmailAudience, string>> = {
  verified_only: "Verified active users",
  all_active: "All active users",
  beta_users: "Beta signups",
  feedback_submitters: "Submitted feedback",
  selected: "Selected users",
};

function toSelectedUserSummary(
  user: OperatorUserSummary,
): OperatorEmailSelectedUser {
  return {
    id: user.id,
    email: user.email,
    effective_plan_tier: user.effective_plan_tier,
    email_verified_at: user.email_verified_at,
    suspended_at: user.suspended_at,
  };
}

function formatResultDetail(
  result: OperatorEmailDispatchResult,
  testOnly: boolean,
): string {
  const prefix = testOnly ? "Test email sent" : "Broadcast processed";
  const parts = [`${result.delivered}/${result.total_recipients} delivered`];
  if (result.queued_for_retry > 0) {
    parts.push(`${result.queued_for_retry} queued for retry`);
  }
  if (result.failed > 0) {
    parts.push(`${result.failed} failed`);
  }
  const suffix = result.sample_error ? ` Reason: ${result.sample_error}` : "";
  return `${prefix}: ${parts.join(", ")}.${suffix}`;
}

function hasAnyComposerContent(fields: {
  subject: string;
  heading: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
  selectedUsersCount: number;
}): boolean {
  return Boolean(
    fields.subject.trim() ||
      fields.heading.trim() ||
      fields.body.trim() ||
      fields.ctaLabel.trim() ||
      fields.ctaUrl.trim() ||
      fields.selectedUsersCount > 0,
  );
}

export function OperatorEmailConsole({
  operatorEmail,
  initialOverview,
  initialUsers,
}: OperatorEmailConsoleProps) {
  const router = useRouter();
  const toast = useToast();

  const [overview, setOverview] =
    useState<OperatorEmailBroadcastOverview>(initialOverview);
  const [audience, setAudience] =
    useState<OperatorEmailAudience>("verified_only");
  const [category, setCategory] =
    useState<OperatorAnnouncementCategory>("announcement");
  const [subject, setSubject] = useState("");
  const [heading, setHeading] = useState("");
  const [body, setBody] = useState("");
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaUrl, setCtaUrl] = useState("");

  // Local drafts, templates & auto-save state
  const [hydrated, setHydrated] = useState(false);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [savedDrafts, setSavedDrafts] = useState<OperatorEmailSavedDraft[]>([]);
  const [savedTemplates, setSavedTemplates] = useState<OperatorEmailTemplate[]>(
    [],
  );
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [libraryTab, setLibraryTab] = useState<string>("drafts");

  // Template modal state
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(
    null,
  );
  const [tplName, setTplName] = useState("");
  const [tplCategory, setTplCategory] =
    useState<OperatorAnnouncementCategory>("announcement");
  const [tplSubject, setTplSubject] = useState("");
  const [tplHeading, setTplHeading] = useState("");
  const [tplBody, setTplBody] = useState("");
  const [tplCtaLabel, setTplCtaLabel] = useState("");
  const [tplCtaUrl, setTplCtaUrl] = useState("");
  const [tplError, setTplError] = useState<string | null>(null);

  // Selected users picker state
  const [userSearch, setUserSearch] = useState("");
  const [usersList, setUsersList] =
    useState<OperatorUsersListResult>(initialUsers);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [selectedUsers, setSelectedUsers] = useState<
    Record<string, OperatorEmailSelectedUser>
  >({});
  const searchSeqRef = useRef(0);

  // Send + modal state
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{
    testOnly: boolean;
    result: OperatorEmailDispatchResult;
  } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [runningDiagnostic, setRunningDiagnostic] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState<{
    delivered: boolean;
    latency_ms: number;
    error: string | null;
  } | null>(null);

  const selectedUserList = useMemo(
    () => Object.values(selectedUsers),
    [selectedUsers],
  );
  const selectedIds = useMemo(
    () => selectedUserList.map((u) => u.id),
    [selectedUserList],
  );

  const latestProgressSnapshot = useMemo<OperatorEmailWorkingProgress>(
    () => ({
      audience,
      category,
      subject,
      heading,
      body,
      ctaLabel,
      ctaUrl,
      selectedUsers: selectedUserList,
      activeDraftId,
      updatedAt: new Date().toISOString(),
    }),
    [
      audience,
      category,
      subject,
      heading,
      body,
      ctaLabel,
      ctaUrl,
      selectedUserList,
      activeDraftId,
    ],
  );
  const latestProgressRef = useRef<OperatorEmailWorkingProgress>(
    latestProgressSnapshot,
  );

  // Hydrate saved drafts, templates, and in-progress composer state after mount
  useEffect(() => {
    let cancelled = false;
    const restoredProgress = loadWorkingProgress();
    const restoredDrafts = loadSavedDrafts();
    const restoredTemplates = loadSavedTemplates();
    const searchParams =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search)
        : null;
    const followUpUserId = searchParams?.get("userId")?.trim() ?? "";
    const followUpEmail = searchParams?.get("email")?.trim() ?? "";
    const followUpSubject = searchParams?.get("subject")?.trim() ?? "";

    queueMicrotask(() => {
      if (cancelled) return;
      setSavedDrafts(restoredDrafts);
      setSavedTemplates(restoredTemplates);
      if (followUpUserId && followUpEmail) {
        setAudience("selected");
        setCategory("announcement");
        setSubject(followUpSubject || "Follow-up on your Gateward Beta feedback");
        setHeading("");
        setBody("");
        setCtaLabel("");
        setCtaUrl("");
        setActiveDraftId(null);
        setSelectedUsers({
          [followUpUserId]: {
            id: followUpUserId,
            email: followUpEmail,
            effective_plan_tier: "free",
            email_verified_at: null,
            suspended_at: null,
          },
        });
      } else if (restoredProgress) {
        setAudience(restoredProgress.audience);
        setCategory(restoredProgress.category);
        setSubject(restoredProgress.subject);
        setHeading(restoredProgress.heading);
        setBody(restoredProgress.body);
        setCtaLabel(restoredProgress.ctaLabel);
        setCtaUrl(restoredProgress.ctaUrl);
        setActiveDraftId(restoredProgress.activeDraftId);
        setLastSavedAt(restoredProgress.updatedAt);
        const restoredMap: Record<string, OperatorEmailSelectedUser> = {};
        for (const u of restoredProgress.selectedUsers) {
          restoredMap[u.id] = u;
        }
        setSelectedUsers(restoredMap);
      }
      setHydrated(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-save working progress smoothly and flush on refresh/tab close
  useEffect(() => {
    if (!hydrated) return;

    const timer = window.setTimeout(() => {
      const hasContent = hasAnyComposerContent({
        subject,
        heading,
        body,
        ctaLabel,
        ctaUrl,
        selectedUsersCount: selectedUserList.length,
      });

      if (!hasContent && !activeDraftId && audience === "verified_only" && category === "announcement") {
        clearWorkingProgress();
        setLastSavedAt(null);
        return;
      }

      const nowIso = new Date().toISOString();
      const snapshot: OperatorEmailWorkingProgress = {
        audience,
        category,
        subject,
        heading,
        body,
        ctaLabel,
        ctaUrl,
        selectedUsers: selectedUserList,
        activeDraftId,
        updatedAt: nowIso,
      };
      if (saveWorkingProgress(snapshot)) {
        setLastSavedAt(nowIso);
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    hydrated,
    audience,
    category,
    subject,
    heading,
    body,
    ctaLabel,
    ctaUrl,
    selectedUserList,
    activeDraftId,
  ]);

  useEffect(() => {
    latestProgressRef.current = latestProgressSnapshot;
  }, [latestProgressSnapshot]);

  useEffect(() => {
    if (!hydrated) return;
    function flushOnHide() {
      const snap = latestProgressRef.current;
      const hasContent = hasAnyComposerContent({
        subject: snap.subject,
        heading: snap.heading,
        body: snap.body,
        ctaLabel: snap.ctaLabel,
        ctaUrl: snap.ctaUrl,
        selectedUsersCount: snap.selectedUsers.length,
      });
      if (hasContent || snap.activeDraftId) {
        saveWorkingProgress({
          ...snap,
          updatedAt: new Date().toISOString(),
        });
      }
    }
    window.addEventListener("beforeunload", flushOnHide);
    window.addEventListener("pagehide", flushOnHide);
    return () => {
      window.removeEventListener("beforeunload", flushOnHide);
      window.removeEventListener("pagehide", flushOnHide);
    };
  }, [hydrated]);

  const activeDraft = useMemo(
    () =>
      activeDraftId
        ? (savedDrafts.find((d) => d.id === activeDraftId) ?? null)
        : null,
    [activeDraftId, savedDrafts],
  );

  const targetCount = useMemo(() => {
    if (audience === "verified_only") {
      return overview.counts.verified_active_users;
    }
    if (audience === "all_active") {
      return overview.counts.active_users;
    }
    if (audience === "beta_users") {
      return overview.counts.beta_active_users ?? 0;
    }
    if (audience === "feedback_submitters") {
      return overview.counts.feedback_active_users ?? 0;
    }
    return selectedIds.length;
  }, [audience, overview.counts, selectedIds.length]);

  const previewParagraphs = useMemo(() => {
    const trimmed = body.trim();
    if (!trimmed) {
      return [
        "Your announcement message will appear here in clean Crisp Light formatting with zero raw HTML.",
      ];
    }
    return trimmed
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter((block) => block.length > 0);
  }, [body]);

  const previewHeading =
    heading.trim() || subject.trim() || "Announcement heading preview";

  const previewCtaValid = useMemo(() => {
    const label = ctaLabel.trim();
    const rawUrl = ctaUrl.trim();
    if (!label || !rawUrl) return false;
    try {
      const parsed = new URL(rawUrl);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }, [ctaLabel, ctaUrl]);

  async function searchUsers(q: string) {
    const reqId = searchSeqRef.current + 1;
    searchSeqRef.current = reqId;
    setLoadingUsers(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      params.set("limit", "25");
      params.set("offset", "0");
      const res = await fetch(`/api/operator/users?${params.toString()}`, {
        cache: "no-store",
      });
      const payload = (await res.json().catch(() => null)) as
        | (OperatorUsersListResult & {
            ok?: boolean;
            code?: string;
            error?: string;
          })
        | null;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/email")
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to search user accounts.");
      }
      if (reqId === searchSeqRef.current) {
        setUsersList(payload);
      }
    } catch (err) {
      if (reqId === searchSeqRef.current) {
        setErrorBanner(
          err instanceof Error ? err.message : "Unable to load users.",
        );
      }
    } finally {
      if (reqId === searchSeqRef.current) {
        setLoadingUsers(false);
      }
    }
  }

  function toggleUserSelection(user: OperatorUserSummary) {
    setSelectedUsers((prev) => {
      const next = { ...prev };
      if (next[user.id]) {
        delete next[user.id];
      } else {
        next[user.id] = toSelectedUserSummary(user);
      }
      return next;
    });
  }

  function removeSelectedUserById(userId: string) {
    setSelectedUsers((prev) => {
      const next = { ...prev };
      delete next[userId];
      return next;
    });
  }

  function selectAllVisibleUsers() {
    setSelectedUsers((prev) => {
      const next = { ...prev };
      for (const user of usersList.users) {
        if (Object.keys(next).length >= 200) break;
        next[user.id] = toSelectedUserSummary(user);
      }
      return next;
    });
  }

  function handleResetComposer() {
    setAudience("verified_only");
    setCategory("announcement");
    setSubject("");
    setHeading("");
    setBody("");
    setCtaLabel("");
    setCtaUrl("");
    setSelectedUsers({});
    setActiveDraftId(null);
    setErrorBanner(null);
    setLastResult(null);
    clearWorkingProgress();
    setLastSavedAt(null);
    toast.info("Composer reset", "Cleared current progress.");
  }

  function handleSaveDraft(asNew: boolean) {
    if (
      !hasAnyComposerContent({
        subject,
        heading,
        body,
        ctaLabel,
        ctaUrl,
        selectedUsersCount: selectedUserList.length,
      })
    ) {
      setErrorBanner(
        "Add a subject, message, or recipient before saving a draft.",
      );
      return;
    }

    const nowIso = new Date().toISOString();
    const draftId =
      !asNew && activeDraftId ? activeDraftId : createClientItemId("draft");
    const draftName =
      subject.trim() || heading.trim() || "Untitled announcement draft";
    const nextDraft: OperatorEmailSavedDraft = {
      id: draftId,
      name: draftName,
      audience,
      category,
      subject,
      heading,
      body,
      ctaLabel,
      ctaUrl,
      selectedUsers: selectedUserList,
      updatedAt: nowIso,
    };

    const updatedList = upsertSavedDraft(savedDrafts, nextDraft);
    setSavedDrafts(updatedList);
    setActiveDraftId(draftId);
    setLibraryTab("drafts");
    setErrorBanner(null);
    toast.success(
      !asNew && activeDraftId ? "Draft updated" : "Draft saved",
      draftName,
    );
  }

  function handleLoadDraft(draft: OperatorEmailSavedDraft) {
    setAudience(draft.audience);
    setCategory(draft.category);
    setSubject(draft.subject);
    setHeading(draft.heading);
    setBody(draft.body);
    setCtaLabel(draft.ctaLabel);
    setCtaUrl(draft.ctaUrl);
    const restoredMap: Record<string, OperatorEmailSelectedUser> = {};
    for (const u of draft.selectedUsers) {
      restoredMap[u.id] = u;
    }
    setSelectedUsers(restoredMap);
    setActiveDraftId(draft.id);
    setErrorBanner(null);
    setLastResult(null);
    toast.info("Draft loaded", draft.name);
  }

  function handleDeleteDraft(draftId: string) {
    setSavedDrafts((prev) => deleteSavedDraft(prev, draftId));
    if (activeDraftId === draftId) {
      setActiveDraftId(null);
    }
    toast.info("Draft removed", "Deleted saved draft from this browser.");
  }

  function openTemplateModal(source: {
    editingId: string | null;
    name: string;
    category: OperatorAnnouncementCategory;
    subject: string;
    heading: string;
    body: string;
    ctaLabel: string;
    ctaUrl: string;
  }) {
    setEditingTemplateId(source.editingId);
    setTplName(source.name);
    setTplCategory(source.category);
    setTplSubject(source.subject);
    setTplHeading(source.heading);
    setTplBody(source.body);
    setTplCtaLabel(source.ctaLabel);
    setTplCtaUrl(source.ctaUrl);
    setTplError(null);
    setTemplateModalOpen(true);
  }

  function handleSaveTemplateModal(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = tplName.trim();
    if (!cleanName) {
      setTplError("Enter a template name.");
      return;
    }
    if (!tplSubject.trim() && !tplBody.trim()) {
      setTplError("Add at least a subject or message body to save a template.");
      return;
    }
    const hasLabel = tplCtaLabel.trim().length > 0;
    const hasUrl = tplCtaUrl.trim().length > 0;
    if (hasLabel !== hasUrl) {
      setTplError(
        "Provide both a CTA button label and destination URL, or leave both blank.",
      );
      return;
    }
    if (hasUrl) {
      try {
        const parsed = new URL(tplCtaUrl.trim());
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          setTplError("Destination URL must start with https:// or http://.");
          return;
        }
      } catch {
        setTplError("Destination URL must be a valid https:// or http:// URL.");
        return;
      }
    }

    const templateId = editingTemplateId ?? createClientItemId("tpl");
    const nextTemplate: OperatorEmailTemplate = {
      id: templateId,
      name: cleanName,
      category: tplCategory,
      subject: tplSubject,
      heading: tplHeading,
      body: tplBody,
      ctaLabel: tplCtaLabel,
      ctaUrl: tplCtaUrl,
      updatedAt: new Date().toISOString(),
    };

    const updated = upsertSavedTemplate(savedTemplates, nextTemplate);
    setSavedTemplates(updated);
    setTemplateModalOpen(false);
    setLibraryTab("templates");
    toast.success(
      editingTemplateId ? "Template updated" : "Template saved",
      cleanName,
    );
  }

  function handleApplyTemplate(tpl: OperatorEmailTemplate) {
    setCategory(tpl.category);
    setSubject(tpl.subject);
    setHeading(tpl.heading);
    setBody(tpl.body);
    setCtaLabel(tpl.ctaLabel);
    setCtaUrl(tpl.ctaUrl);
    setActiveDraftId(null);
    setErrorBanner(null);
    setLastResult(null);
    toast.info("Template applied", tpl.name);
  }

  function handleDeleteTemplate(templateId: string) {
    setSavedTemplates((prev) => deleteSavedTemplate(prev, templateId));
    toast.info("Template deleted", "Removed custom template from this browser.");
  }

  function validateComposer(testOnly: boolean): string | null {
    if (subject.trim().length < 1) {
      return "Enter an email subject before sending.";
    }
    if (body.trim().length < 1) {
      return "Enter an announcement message before sending.";
    }
    const hasLabel = ctaLabel.trim().length > 0;
    const hasUrl = ctaUrl.trim().length > 0;
    if (hasLabel !== hasUrl) {
      return "Provide both a CTA button label and destination URL, or leave both blank.";
    }
    if (hasUrl) {
      try {
        const parsed = new URL(ctaUrl.trim());
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          return "Destination URL must start with https:// or http://.";
        }
      } catch {
        return "Destination URL must be a valid https:// or http:// URL.";
      }
    }
    if (!testOnly && audience === "selected" && selectedIds.length === 0) {
      return "Select at least one recipient user before sending.";
    }
    if (!testOnly && targetCount === 0) {
      return "There are 0 matching users for the selected audience.";
    }
    return null;
  }

  async function handleRunTransportCheck() {
    setRunningDiagnostic(true);
    setDiagnosticResult(null);
    try {
      const res = await fetch("/api/operator/email/diagnostics", {
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        delivered?: boolean;
        latency_ms?: number;
        error?: string | null;
        code?: string;
        diagnostics?: OperatorEmailDiagnostics;
      } | null;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/email")
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Diagnostic check failed.");
      }
      if (payload.diagnostics) {
        setOverview((prev) => ({ ...prev, diagnostics: payload.diagnostics! }));
      }
      const nextDiag = {
        delivered: Boolean(payload.delivered),
        latency_ms: payload.latency_ms ?? 0,
        error: payload.error ?? null,
      };
      setDiagnosticResult(nextDiag);
      if (nextDiag.delivered) {
        toast.success(
          "Email transport healthy",
          `Delivered check to ${operatorEmail} in ${nextDiag.latency_ms} ms.`,
        );
      } else {
        toast.error(
          "Email transport check failed",
          nextDiag.error ?? "Check RESEND_API_KEY / SMTP settings.",
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Diagnostic request failed.";
      setDiagnosticResult({ delivered: false, latency_ms: 0, error: msg });
      toast.error("Diagnostic failed", msg);
    } finally {
      setRunningDiagnostic(false);
    }
  }

  async function dispatchBroadcast(testOnly: boolean) {
    const clientError = validateComposer(testOnly);
    if (clientError) {
      setErrorBanner(clientError);
      setConfirmOpen(false);
      toast.error("Cannot send announcement", clientError);
      return;
    }

    setErrorBanner(null);
    setLastResult(null);
    if (testOnly) {
      setSendingTest(true);
    } else {
      setSendingBroadcast(true);
    }

    try {
      const res = await fetch("/api/operator/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audience,
          category,
          subject: subject.trim(),
          heading: heading.trim() || null,
          body: body.trim(),
          cta_label: ctaLabel.trim() || null,
          cta_url: ctaUrl.trim() || null,
          test_only: testOnly,
          user_ids: audience === "selected" ? selectedIds : [],
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        test_only?: boolean;
        result?: OperatorEmailDispatchResult;
        overview?: OperatorEmailBroadcastOverview;
        code?: string;
        error?: string;
      } | null;

      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/email")
      ) {
        return;
      }

      if (
        !testOnly &&
        res.status === 403 &&
        payload?.code === "STEP_UP_REQUIRED"
      ) {
        setConfirmOpen(false);
        setStepUpOpen(true);
        return;
      }

      if (!res.ok || !payload?.ok || !payload.result) {
        throw new Error(payload?.error ?? "Unable to send email announcement.");
      }

      if (payload.overview) {
        setOverview(payload.overview);
      }
      setLastResult({ testOnly, result: payload.result });
      setConfirmOpen(false);

      const summary = formatResultDetail(payload.result, testOnly);
      if (payload.result.delivered === 0 && payload.result.failed > 0) {
        setErrorBanner(summary);
        toast.error(
          testOnly ? "Test email failed" : "Broadcast failed",
          summary,
        );
      } else if (
        payload.result.failed > 0 ||
        payload.result.queued_for_retry > 0
      ) {
        toast.warning(
          testOnly ? "Test email status" : "Broadcast partially queued",
          summary,
        );
      } else {
        toast.success(
          testOnly ? "Test email sent" : "Announcement sent",
          summary,
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to send email broadcast.";
      setErrorBanner(msg);
      setConfirmOpen(false);
      toast.error("Delivery error", msg);
    } finally {
      setSendingTest(false);
      setSendingBroadcast(false);
    }
  }

  const libraryTabs: TabItem[] = [
    {
      id: "drafts",
      label: "Saved Drafts",
      badge: (
        <Badge variant="neutral" size="sm">
          {savedDrafts.length}
        </Badge>
      ),
      content: (
        <div className="space-y-3">
          {savedDrafts.length === 0 ? (
            <p className="py-3 text-xs text-muted">
              No saved drafts yet. Click <strong>Save draft</strong> in the
              composer above to keep an announcement for later, or keep typing —
              your active progress also auto-saves automatically on refresh.
            </p>
          ) : (
            savedDrafts.map((draft) => {
              const isCurrent = draft.id === activeDraftId;
              const snippet = draft.body.trim().slice(0, 140);
              return (
                <div
                  key={draft.id}
                  className={`flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-start sm:justify-between ${
                    isCurrent
                      ? "border-accent/40 bg-accent-soft/40"
                      : "border-border bg-canvas"
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fg">
                        {draft.name}
                      </span>
                      {isCurrent && (
                        <Badge variant="accent" size="sm">
                          Open in composer
                        </Badge>
                      )}
                      <Badge variant="neutral" size="sm">
                        {CATEGORY_LABELS[draft.category]}
                      </Badge>
                      <Badge variant="neutral" size="sm">
                        {AUDIENCE_LABELS[draft.audience]}
                      </Badge>
                    </div>
                    {snippet && (
                      <p className="text-xs text-fg-secondary">
                        {snippet}
                        {draft.body.trim().length > 140 ? "..." : ""}
                      </p>
                    )}
                    <p className="text-[11px] text-muted">
                      Saved {formatShortTimestamp(draft.updatedAt)}
                      {draft.audience === "selected"
                        ? ` · ${draft.selectedUsers.length} selected recipient(s)`
                        : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => handleLoadDraft(draft)}
                    >
                      Resume
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        openTemplateModal({
                          editingId: null,
                          name: draft.name,
                          category: draft.category,
                          subject: draft.subject,
                          heading: draft.heading,
                          body: draft.body,
                          ctaLabel: draft.ctaLabel,
                          ctaUrl: draft.ctaUrl,
                        })
                      }
                    >
                      Make template
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => handleDeleteDraft(draft.id)}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ),
    },
    {
      id: "templates",
      label: "Templates",
      badge: (
        <Badge variant="neutral" size="sm">
          {savedTemplates.length}
        </Badge>
      ),
      content: (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-fg">
                Your reusable templates
              </p>
              <p className="text-xs text-muted">
                Saved templates keep your layout, subject, body, and CTA ready
                to reuse for future updates.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                openTemplateModal({
                  editingId: null,
                  name: "",
                  category,
                  subject,
                  heading,
                  body,
                  ctaLabel,
                  ctaUrl,
                })
              }
            >
              New template
            </Button>
          </div>

          {savedTemplates.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-canvas p-4 text-xs text-muted">
              No custom templates saved yet. Click <strong>New template</strong>{" "}
              or save your current announcement with{" "}
              <strong>Save as template</strong>.
            </div>
          ) : (
            <div className="space-y-2.5">
              {savedTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col gap-3 rounded-lg border border-border bg-canvas p-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fg">
                        {tpl.name}
                      </span>
                      <Badge variant="neutral" size="sm">
                        {CATEGORY_LABELS[tpl.category]}
                      </Badge>
                    </div>
                    {tpl.subject && (
                      <p className="text-xs font-medium text-fg-secondary">
                        Subject: {tpl.subject}
                      </p>
                    )}
                    <p className="text-xs text-muted">
                      {tpl.body.trim().slice(0, 140)}
                      {tpl.body.trim().length > 140 ? "..." : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => handleApplyTemplate(tpl)}
                    >
                      Use template
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        openTemplateModal({
                          editingId: tpl.id,
                          name: tpl.name,
                          category: tpl.category,
                          subject: tpl.subject,
                          heading: tpl.heading,
                          body: tpl.body,
                          ctaLabel: tpl.ctaLabel,
                          ctaUrl: tpl.ctaUrl,
                        })
                      }
                    >
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => handleDeleteTemplate(tpl.id)}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2.5 border-t border-border pt-4">
            <p className="text-xs font-semibold text-fg">Starter templates</p>
            <div className="grid gap-3 md:grid-cols-3">
              {BUILT_IN_ANNOUNCEMENT_TEMPLATES.map((starter) => (
                <div
                  key={starter.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-canvas p-3.5"
                >
                  <div className="space-y-1">
                    <Badge variant="neutral" size="sm">
                      {CATEGORY_LABELS[starter.category]}
                    </Badge>
                    <p className="pt-1 text-xs font-semibold text-fg">
                      {starter.name}
                    </p>
                    <p className="text-xs text-muted">{starter.subject}</p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => handleApplyTemplate(starter)}
                    className="w-full"
                  >
                    Use starter
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </div>
      ),
    },
  ];

  const deliveryFeedbackBanner = errorBanner ? (
    <AlertBanner
      variant="danger"
      title="Delivery error"
      onDismiss={() => setErrorBanner(null)}
    >
      {errorBanner}
    </AlertBanner>
  ) : lastResult ? (
    <AlertBanner
      variant={
        lastResult.result.delivered === 0 && lastResult.result.failed > 0
          ? "danger"
          : lastResult.result.failed > 0 ||
              lastResult.result.queued_for_retry > 0
            ? "warning"
            : "success"
      }
      title={
        lastResult.testOnly
          ? "Test email processed"
          : "Announcement broadcast result"
      }
      onDismiss={() => setLastResult(null)}
    >
      {formatResultDetail(lastResult.result, lastResult.testOnly)}
    </AlertBanner>
  ) : null;

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Command & Health"
        title="Email Broadcasts"
        description="Send Crisp Light public announcements, beta updates, or security notices to all users or specific recipients."
        actions={
          <Badge variant={overview.email_configured ? "success" : "warning"}>
            {overview.email_configured
              ? "Outbound email ready"
              : "Email provider not configured"}
          </Badge>
        }
      />

      {!overview.email_configured && (
        <AlertBanner
          variant="warning"
          title="Outbound email transport is not configured"
        >
          Set <code>RESEND_API_KEY</code> or SMTP credentials in your production
          environment before broadcasting announcements.
        </AlertBanner>
      )}

      {deliveryFeedbackBanner}

      {/* Audience overview strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <p className="text-xs font-medium text-muted">
                Verified active
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
                {overview.counts.verified_active_users}
              </p>
            </div>
            <Badge variant="success" size="sm">
              Default
            </Badge>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <p className="text-xs font-medium text-muted">All active</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
                {overview.counts.active_users}
              </p>
            </div>
            <span className="text-xs text-fg-secondary">
              {overview.counts.suspended_users} paused
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <p className="text-xs font-medium text-muted">Beta signups</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
                {overview.counts.beta_active_users ?? 0}
              </p>
            </div>
            <Badge variant="accent" size="sm">
              Beta
            </Badge>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <p className="text-xs font-medium text-muted">
                Submitted feedback
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
                {overview.counts.feedback_active_users ?? 0}
              </p>
            </div>
            <Badge variant="success" size="sm">
              Feedback
            </Badge>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <p className="text-xs font-medium text-muted">Selected queue</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
                {selectedIds.length}
              </p>
            </div>
            <span className="text-xs text-fg-secondary">Max 200</span>
          </CardContent>
        </Card>
      </div>

      {/* Email Health & Transport Diagnostics Card */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Email health &amp; transport diagnostics</CardTitle>
            <CardDescription>
              Live outbound provider config, 24h send activity, and retry queue
              health.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={runningDiagnostic}
            onClick={() => void handleRunTransportCheck()}
            className="w-full sm:w-auto"
          >
            Run transport check
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-border bg-canvas px-3 py-2.5">
              <p className="text-[11px] font-medium text-muted">Transport</p>
              <div className="mt-1">
                <Badge
                  variant={
                    overview.diagnostics.transport === "unconfigured"
                      ? "warning"
                      : "success"
                  }
                  size="sm"
                >
                  {overview.diagnostics.transport === "resend"
                    ? "Resend HTTPS API"
                    : overview.diagnostics.transport === "smtp"
                      ? "SMTP"
                      : "Unconfigured"}
                </Badge>
              </div>
            </div>
            <div className="rounded-lg border border-border bg-canvas px-3 py-2.5">
              <p className="text-[11px] font-medium text-muted">From address</p>
              <p className="mt-1 truncate font-mono text-xs text-fg">
                {overview.diagnostics.from_address}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-canvas px-3 py-2.5">
              <p className="text-[11px] font-medium text-muted">
                Direct sent (24h)
              </p>
              <p className="mt-1 text-sm font-semibold tabular-nums text-fg">
                {overview.diagnostics.direct_sent_24h}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-canvas px-3 py-2.5">
              <p className="text-[11px] font-medium text-muted">
                Retry queue (email.send)
              </p>
              <p className="mt-1 text-xs font-medium tabular-nums text-fg">
                {overview.diagnostics.queue_pending} pending ·{" "}
                {overview.diagnostics.queue_failed} retrying ·{" "}
                {overview.diagnostics.queue_dead_letter} dead
              </p>
            </div>
          </div>

          {diagnosticResult && (
            <AlertBanner
              variant={diagnosticResult.delivered ? "success" : "danger"}
              onDismiss={() => setDiagnosticResult(null)}
            >
              {diagnosticResult.delivered
                ? `Transport check passed: delivered live probe to ${operatorEmail} in ${diagnosticResult.latency_ms} ms.`
                : `Transport check failed (${diagnosticResult.latency_ms} ms): ${diagnosticResult.error ?? "Unknown delivery error"}`}
            </AlertBanner>
          )}
        </CardContent>
      </Card>

      {/* Main Composer + Live Preview */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle>Compose announcement</CardTitle>
                <CardDescription>
                  Renders in Gateward Crisp Light HTML with plain-text fallback
                  (raw HTML tags are automatically escaped).
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {activeDraft && (
                  <Badge variant="accent" size="sm">
                    Draft: {activeDraft.name.slice(0, 28)}
                  </Badge>
                )}
                <Badge variant="neutral" size="sm">
                  {lastSavedAt ? "Progress saved" : "Auto-save ready"}
                </Badge>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleResetComposer}
                >
                  Reset
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Audience selector */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-fg">Recipients</p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {(
                  [
                    {
                      id: "verified_only" as const,
                      title: "Verified active",
                      meta: `${overview.counts.verified_active_users} users`,
                    },
                    {
                      id: "all_active" as const,
                      title: "All active",
                      meta: `${overview.counts.active_users} users`,
                    },
                    {
                      id: "beta_users" as const,
                      title: "Beta signups",
                      meta: `${overview.counts.beta_active_users ?? 0} users`,
                    },
                    {
                      id: "feedback_submitters" as const,
                      title: "Submitted feedback",
                      meta: `${overview.counts.feedback_active_users ?? 0} users`,
                    },
                    {
                      id: "selected" as const,
                      title: "Selected users",
                      meta: `${selectedIds.length} chosen`,
                    },
                  ] as const
                ).map((option) => {
                  const active = audience === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setAudience(option.id)}
                      className={`flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        active
                          ? "border-accent bg-accent-soft text-fg"
                          : "border-border bg-canvas text-fg-secondary hover:bg-surface hover:text-fg"
                      }`}
                    >
                      <span className="text-xs font-semibold text-fg">
                        {option.title}
                      </span>
                      <span className="mt-0.5 text-[11px] text-muted">
                        {option.meta}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Targeted User Picker */}
            {audience === "selected" && (
              <div className="space-y-3 rounded-xl border border-border bg-canvas p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-fg">
                    Choose specific users ({selectedIds.length} selected)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={selectAllVisibleUsers}
                      disabled={usersList.users.length === 0}
                    >
                      Select visible
                    </Button>
                    {selectedIds.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedUsers({})}
                      >
                        Clear all
                      </Button>
                    )}
                  </div>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void searchUsers(userSearch);
                  }}
                  className="flex flex-col gap-2 sm:flex-row"
                >
                  <div className="min-w-0 flex-1">
                    <Input
                      aria-label="Search user email"
                      type="search"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Filter by email address..."
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    loading={loadingUsers}
                    className="w-full sm:w-auto"
                  >
                    Search
                  </Button>
                </form>

                {selectedUserList.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedUserList.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => removeSelectedUserById(u.id)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-fg hover:bg-surface"
                        title="Remove recipient"
                      >
                        <span className="max-w-[200px] truncate">{u.email}</span>
                        <span aria-hidden="true" className="text-muted">
                          ×
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {usersList.users.length === 0 ? (
                    <p className="py-4 text-center text-xs text-muted">
                      No accounts matched your search.
                    </p>
                  ) : (
                    usersList.users.map((u) => {
                      const checked = Boolean(selectedUsers[u.id]);
                      return (
                        <div
                          key={u.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2"
                        >
                          <Checkbox
                            label={
                              <span className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-medium text-fg">
                                  {u.email}
                                </span>
                                <Badge variant="neutral" size="sm">
                                  {u.effective_plan_tier}
                                </Badge>
                                {!u.email_verified_at && (
                                  <Badge variant="warning" size="sm">
                                    Unverified
                                  </Badge>
                                )}
                                {u.suspended_at && (
                                  <Badge variant="danger" size="sm">
                                    Suspended
                                  </Badge>
                                )}
                              </span>
                            }
                            checked={checked}
                            onChange={() => toggleUserSelection(u)}
                          />
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                label="Category"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as OperatorAnnouncementCategory)
                }
              >
                <option value="announcement">Gateward announcement</option>
                <option value="product_update">Product update</option>
                <option value="maintenance">Maintenance notice</option>
                <option value="security">Security advisory</option>
              </Select>

              <Input
                label="Heading (optional)"
                type="text"
                maxLength={160}
                value={heading}
                onChange={(e) => setHeading(e.target.value)}
                placeholder="Defaults to email subject"
              />
            </div>

            <Input
              label="Subject line"
              type="text"
              required
              maxLength={140}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Important update on Gateward Open Beta"
              hint={`${subject.trim().length}/140 characters`}
            />

            <Textarea
              label="Message body"
              rows={7}
              required
              maxLength={6000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={
                "Hi everyone,\n\nWe just released an update to Gateward...\n\nReply anytime to contact@gateward.dev if you have feedback."
              }
              hint="Separate paragraphs with a blank line. Your draft progress auto-saves locally on every edit."
            />

            <div className="grid gap-4 rounded-xl border border-border bg-canvas p-4 sm:grid-cols-2">
              <Input
                label="CTA button label (optional)"
                type="text"
                maxLength={60}
                value={ctaLabel}
                onChange={(e) => setCtaLabel(e.target.value)}
                placeholder="Open Gateward"
              />
              <Input
                label="CTA destination URL (optional)"
                type="url"
                maxLength={500}
                value={ctaUrl}
                onChange={(e) => setCtaUrl(e.target.value)}
                placeholder="https://gateward.dev/app"
              />
            </div>

            {/* Inline validation/delivery alert directly above Send controls */}
            {deliveryFeedbackBanner}

            <div className="space-y-3 border-t border-border pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => handleSaveDraft(false)}
                >
                  {activeDraft ? "Update draft" : "Save draft"}
                </Button>
                {activeDraft && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleSaveDraft(true)}
                  >
                    Save as new draft
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    openTemplateModal({
                      editingId: null,
                      name: subject.trim() || heading.trim() || "",
                      category,
                      subject,
                      heading,
                      body,
                      ctaLabel,
                      ctaUrl,
                    })
                  }
                >
                  Save as template
                </Button>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={sendingTest}
                  disabled={sendingBroadcast}
                  leftIcon={<MailIcon className="h-4 w-4" />}
                  onClick={() => void dispatchBroadcast(true)}
                  className="w-full sm:w-auto"
                >
                  Send test to {operatorEmail}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={sendingTest || sendingBroadcast}
                  onClick={() => {
                    const err = validateComposer(false);
                    if (err) {
                      setErrorBanner(err);
                      toast.error("Cannot send announcement", err);
                      return;
                    }
                    setErrorBanner(null);
                    setConfirmOpen(true);
                  }}
                  className="w-full sm:w-auto"
                >
                  Review &amp; send ({targetCount})
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Live Crisp Light Email Preview */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Live email preview</CardTitle>
            <CardDescription>
              Preview of how recipients see your message in their inbox.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="rounded-xl border border-border bg-canvas p-4">
              <div className="mx-auto max-w-md rounded-xl border border-border bg-surface p-5 shadow-xs">
                <div className="mb-3 flex items-center gap-2 border-b border-border pb-3">
                  <GatewardLogo className="h-5 w-5 shrink-0" />
                  <span className="text-xs font-semibold text-fg">Gateward</span>
                </div>
                <p className="text-xs font-semibold text-accent">
                  {CATEGORY_LABELS[category]}
                </p>
                <h3 className="mt-1 font-display text-lg font-semibold leading-snug text-fg">
                  {previewHeading}
                </h3>
                <div className="mt-3 space-y-3 text-xs leading-relaxed text-fg-secondary">
                  {previewParagraphs.map((para, idx) => (
                    <p key={idx} className="whitespace-pre-line">
                      {para}
                    </p>
                  ))}
                </div>
                {previewCtaValid && (
                  <div className="mt-4">
                    <span className="inline-flex items-center rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white">
                      {ctaLabel.trim()}
                    </span>
                  </div>
                )}
                <p className="mt-5 border-t border-border pt-3 text-[11px] text-muted">
                  You are receiving this notice regarding your Gateward account.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Saved Drafts & Reusable Templates */}
      <Card>
        <CardHeader>
          <CardTitle>Drafts &amp; reusable templates</CardTitle>
          <CardDescription>
            Save works-in-progress to pick up later or create reusable
            templates for recurring Open Beta and product announcements. Saved
            locally in this browser.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs
            items={libraryTabs}
            value={libraryTab}
            onChange={setLibraryTab}
            ariaLabel="Drafts and reusable templates"
            wrap
          />
        </CardContent>
      </Card>

      {/* Recent Broadcast History */}
      <Card>
        <CardHeader>
          <CardTitle>Recent broadcasts</CardTitle>
          <CardDescription>
            Hash-chained audit log of announcements dispatched from Gateward
            Sentinel.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {overview.recent_broadcasts.length === 0 ? (
            <p className="text-xs text-muted">
              No announcements have been sent yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {overview.recent_broadcasts.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas px-4 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fg">
                        {entry.subject}
                      </span>
                      <Badge variant="neutral" size="sm">
                        {CATEGORY_LABELS[entry.category]}
                      </Badge>
                      <Badge variant="neutral" size="sm">
                        {AUDIENCE_LABELS[entry.audience]}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted">
                      Sent {formatShortTimestamp(entry.created_at)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge variant="success" size="sm">
                      {entry.delivered}/{entry.total_recipients} delivered
                    </Badge>
                    {entry.queued_for_retry > 0 && (
                      <Badge variant="warning" size="sm">
                        {entry.queued_for_retry} queued
                      </Badge>
                    )}
                    {entry.failed > 0 && (
                      <Badge variant="danger" size="sm">
                        {entry.failed} failed
                      </Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Save / Edit Template Modal */}
      <Modal
        isOpen={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        eyebrow="Reusable Template"
        title={editingTemplateId ? "Edit email template" : "Save email template"}
        description="Save a reusable category, subject, message body, and optional button for future Sentinel announcements."
        size="lg"
      >
        <form onSubmit={handleSaveTemplateModal} className="space-y-4">
          {tplError && (
            <AlertBanner variant="danger" onDismiss={() => setTplError(null)}>
              {tplError}
            </AlertBanner>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Template name"
              type="text"
              required
              maxLength={80}
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="CPA Monthly Update"
            />
            <Select
              label="Category"
              value={tplCategory}
              onChange={(e) =>
                setTplCategory(e.target.value as OperatorAnnouncementCategory)
              }
            >
              <option value="announcement">Gateward announcement</option>
              <option value="product_update">Product update</option>
              <option value="maintenance">Maintenance notice</option>
              <option value="security">Security advisory</option>
            </Select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Subject line"
              type="text"
              maxLength={140}
              value={tplSubject}
              onChange={(e) => setTplSubject(e.target.value)}
              placeholder="New updates in Gateward"
            />
            <Input
              label="Heading (optional)"
              type="text"
              maxLength={160}
              value={tplHeading}
              onChange={(e) => setTplHeading(e.target.value)}
              placeholder="Defaults to subject"
            />
          </div>
          <Textarea
            label="Message body"
            rows={5}
            maxLength={6000}
            value={tplBody}
            onChange={(e) => setTplBody(e.target.value)}
            placeholder="Write the reusable announcement message..."
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="CTA button label (optional)"
              type="text"
              maxLength={60}
              value={tplCtaLabel}
              onChange={(e) => setTplCtaLabel(e.target.value)}
              placeholder="Open Workspace"
            />
            <Input
              label="CTA destination URL (optional)"
              type="url"
              maxLength={500}
              value={tplCtaUrl}
              onChange={(e) => setTplCtaUrl(e.target.value)}
              placeholder="https://gateward.dev/app"
            />
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setTemplateModalOpen(false)}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" className="w-full sm:w-auto">
              {editingTemplateId ? "Update template" : "Save template"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Final Confirmation Modal */}
      <Modal
        isOpen={confirmOpen}
        onClose={() => {
          if (!sendingBroadcast) setConfirmOpen(false);
        }}
        eyebrow="Broadcast Confirmation"
        title="Send email announcement now?"
        description="This immediately dispatches your announcement and logs a permanent entry in the Sentinel governance audit chain."
        preventClose={sendingBroadcast}
      >
        <div className="space-y-4">
          <div className="space-y-2 rounded-lg border border-border bg-canvas p-3.5 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-muted">Audience</span>
              <span className="font-semibold text-fg">
                {AUDIENCE_LABELS[audience]} ({targetCount} recipient
                {targetCount === 1 ? "" : "s"})
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted">Category</span>
              <span className="font-medium text-fg">
                {CATEGORY_LABELS[category]}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted">Subject</span>
              <span className="truncate font-medium text-fg">
                {subject.trim()}
              </span>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={sendingBroadcast}
              onClick={() => setConfirmOpen(false)}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={sendingBroadcast}
              onClick={() => void dispatchBroadcast(false)}
              className="w-full sm:w-auto"
            >
              Send to {targetCount} recipient{targetCount === 1 ? "" : "s"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Step-Up Modal */}
      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => setStepUpOpen(false)}
        actionDescription="Confirm your operator identity to authorize sending a user-facing email announcement."
        onVerified={async () => {
          setStepUpOpen(false);
          await dispatchBroadcast(false);
        }}
      />
    </div>
  );
}
