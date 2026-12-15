"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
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
  Textarea,
  useToast,
} from "@/components/ui";
import type {
  OperatorEmailBroadcastOverview,
  OperatorEmailDispatchResult,
} from "@/lib/operator/announcements";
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
  selected: "Selected users",
};

function formatResultDetail(
  result: OperatorEmailDispatchResult,
  testOnly: boolean,
): string {
  const prefix = testOnly ? "Test email sent" : "Broadcast completed";
  const parts = [`${result.delivered}/${result.total_recipients} delivered`];
  if (result.queued_for_retry > 0) {
    parts.push(`${result.queued_for_retry} queued for retry`);
  }
  if (result.failed > 0) {
    parts.push(`${result.failed} failed`);
  }
  const suffix = result.sample_error ? ` (${result.sample_error})` : "";
  return `${prefix}: ${parts.join(", ")}.${suffix}`;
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

  // Selected users picker state
  const [userSearch, setUserSearch] = useState("");
  const [usersList, setUsersList] = useState<OperatorUsersListResult>(initialUsers);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [selectedUsers, setSelectedUsers] = useState<
    Record<string, OperatorUserSummary>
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

  const selectedUserList = useMemo(
    () => Object.values(selectedUsers),
    [selectedUsers],
  );
  const selectedIds = useMemo(
    () => selectedUserList.map((u) => u.id),
    [selectedUserList],
  );

  const targetCount = useMemo(() => {
    if (audience === "verified_only") {
      return overview.counts.verified_active_users;
    }
    if (audience === "all_active") {
      return overview.counts.active_users;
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
        | (OperatorUsersListResult & { ok?: boolean; code?: string; error?: string })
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
        next[user.id] = user;
      }
      return next;
    });
  }

  function selectAllVisibleUsers() {
    setSelectedUsers((prev) => {
      const next = { ...prev };
      for (const user of usersList.users) {
        if (Object.keys(next).length >= 200) break;
        next[user.id] = user;
      }
      return next;
    });
  }

  function validateComposer(testOnly: boolean): string | null {
    if (subject.trim().length < 3) {
      return "Enter an email subject of at least 3 characters.";
    }
    if (body.trim().length < 10) {
      return "Enter an announcement message of at least 10 characters.";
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

  async function dispatchBroadcast(testOnly: boolean) {
    const clientError = validateComposer(testOnly);
    if (clientError) {
      setErrorBanner(clientError);
      setConfirmOpen(false);
      return;
    }

    setErrorBanner(null);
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

      if (!testOnly && res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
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
      if (payload.result.failed > 0 && payload.result.delivered === 0) {
        setErrorBanner(summary);
      } else {
        toast.success(
          testOnly ? "Test email sent" : "Announcement dispatched",
          summary,
        );
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to send email broadcast.",
      );
      setConfirmOpen(false);
    } finally {
      setSendingTest(false);
      setSendingBroadcast(false);
    }
  }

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

      {errorBanner && (
        <AlertBanner
          variant="danger"
          title="Delivery error"
          onDismiss={() => setErrorBanner(null)}
        >
          {errorBanner}
        </AlertBanner>
      )}

      {lastResult && (
        <AlertBanner
          variant={
            lastResult.result.failed > 0 && lastResult.result.delivered === 0
              ? "danger"
              : lastResult.result.failed > 0 ||
                  lastResult.result.queued_for_retry > 0
                ? "warning"
                : "success"
          }
          title={
            lastResult.testOnly
              ? "Test announcement processed"
              : "Announcement broadcast complete"
          }
          onDismiss={() => setLastResult(null)}
        >
          {formatResultDetail(lastResult.result, lastResult.testOnly)}
        </AlertBanner>
      )}

      {/* Audience overview strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <p className="text-xs font-medium text-muted">
                Verified active users
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
                {overview.counts.verified_active_users}
              </p>
            </div>
            <Badge variant="success" size="sm">
              Recommended
            </Badge>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <p className="text-xs font-medium text-muted">
                All active users
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
                {overview.counts.active_users}
              </p>
            </div>
            <span className="text-xs text-fg-secondary">
              {overview.counts.suspended_users} suspended excluded
            </span>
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
            <span className="text-xs text-fg-secondary">Max 200 per send</span>
          </CardContent>
        </Card>
      </div>

      {/* Main Composer + Live Preview */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>Compose announcement</CardTitle>
            <CardDescription>
              Messages render in Gateward Crisp Light HTML with plain-text
              fallback. Plain text only — raw HTML tags are automatically
              escaped.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Audience selector */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-fg">Recipients</p>
              <div className="grid gap-2 sm:grid-cols-3">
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
                        onClick={() => toggleUserSelection(u)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-fg hover:bg-surface"
                        title="Remove recipient"
                      >
                        <span className="truncate max-w-[200px]">{u.email}</span>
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
              hint="Separate paragraphs with a blank line. Keys and links never require user logins."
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

            <div className="flex flex-col gap-2.5 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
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
                      <Badge variant="info" size="sm">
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
