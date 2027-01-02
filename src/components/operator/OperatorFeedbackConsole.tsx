"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { redirectIfOperatorUnlockRequired } from "@/components/operator/operator-fetch";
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
  Input,
  MailIcon,
  Modal,
  SectionHeader,
  Select,
  Textarea,
  useToast,
} from "@/components/ui";
import type { BetaFeedbackCategory } from "@/lib/email/templates";
import type {
  BetaFeedbackItem,
  BetaFeedbackStatus,
  OperatorBetaFeedbackListResult,
} from "@/lib/operator/feedback";
import { formatShortTimestamp } from "@/lib/operator/format";

interface OperatorFeedbackConsoleProps {
  initialData: OperatorBetaFeedbackListResult;
  initialQuery?: string;
}

const CATEGORY_LABELS: Readonly<Record<BetaFeedbackCategory, string>> = {
  bug: "Bug report",
  feature: "Feature idea",
  ux: "UX & design",
  general: "General feedback",
  early_access: "Early access request",
};

const STATUS_LABELS: Readonly<Record<BetaFeedbackStatus, string>> = {
  new: "New",
  reviewed: "Reviewed",
  planned: "Planned",
  shipped: "Shipped",
  archived: "Archived",
};

function getStatusBadgeVariant(
  status: BetaFeedbackStatus,
): "info" | "neutral" | "warning" | "success" {
  switch (status) {
    case "new":
      return "warning";
    case "reviewed":
      return "info";
    case "planned":
      return "info";
    case "shipped":
      return "success";
    case "archived":
      return "neutral";
  }
}

export function OperatorFeedbackConsole({
  initialData,
  initialQuery = "",
}: OperatorFeedbackConsoleProps) {
  const router = useRouter();
  const toast = useToast();

  const [data, setData] = useState<OperatorBetaFeedbackListResult>(initialData);
  const [statusFilter, setStatusFilter] = useState<"all" | BetaFeedbackStatus>(
    "all",
  );
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | BetaFeedbackCategory
  >("all");
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [appliedQuery, setAppliedQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  // Triage modal state
  const [editingItem, setEditingItem] = useState<BetaFeedbackItem | null>(null);
  const [editStatus, setEditStatus] = useState<BetaFeedbackStatus>("reviewed");
  const [editNote, setEditNote] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  async function refreshFeedback(
    nextStatus: "all" | BetaFeedbackStatus = statusFilter,
    nextCategory: "all" | BetaFeedbackCategory = categoryFilter,
    nextQuery: string = appliedQuery,
  ) {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorBanner(null);
    try {
      const params = new URLSearchParams();
      params.set("status", nextStatus);
      params.set("category", nextCategory);
      if (nextQuery.trim()) {
        params.set("q", nextQuery.trim());
      }
      params.set("limit", "50");
      params.set("offset", "0");

      const res = await fetch(`/api/operator/feedback?${params.toString()}`, {
        cache: "no-store",
      });
      const payload = (await res.json().catch(() => null)) as
        | (OperatorBetaFeedbackListResult & {
            ok?: boolean;
            code?: string;
            error?: string;
          })
        | null;

      if (seq !== fetchSeqRef.current) return;
      if (
        redirectIfOperatorUnlockRequired(
          res,
          payload,
          router,
          "/operator/feedback",
        )
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to load beta feedback.");
      }
      setData(payload);
    } catch (err) {
      if (seq === fetchSeqRef.current) {
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to load beta feedback.",
        );
      }
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }

  function openTriageModal(item: BetaFeedbackItem) {
    setEditingItem(item);
    setEditStatus(item.status === "new" ? "reviewed" : item.status);
    setEditNote(item.operator_note ?? "");
  }

  async function handleSaveTriage(e: React.FormEvent) {
    e.preventDefault();
    if (!editingItem) return;
    setSavingEdit(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/operator/feedback/${encodeURIComponent(editingItem.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: editStatus,
            operator_note: editNote.trim() || null,
          }),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        item?: BetaFeedbackItem;
        code?: string;
        error?: string;
      } | null;

      if (
        redirectIfOperatorUnlockRequired(
          res,
          payload,
          router,
          "/operator/feedback",
        )
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to update feedback status.");
      }

      toast.success(
        "Feedback updated",
        `Marked as ${STATUS_LABELS[editStatus]}.`,
      );
      setEditingItem(null);
      await refreshFeedback();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to save triage update.";
      setErrorBanner(msg);
      toast.error("Update failed", msg);
    } finally {
      setSavingEdit(false);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Command & Health"
        title="Beta Feedback Inbox"
        description="Track bug reports, feature requests, and star ratings submitted by Open Beta testers."
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => void refreshFeedback()}
          >
            Refresh
          </Button>
        }
      />

      {data.migration_required && (
        <AlertBanner
          variant="warning"
          title="Database migration 0046 required"
        >
          Run <code>migrations/0046_sentinel_feedback_and_access_codes.sql</code>{" "}
          in Supabase or <code>npm run db:migrate</code> to start storing new
          beta feedback submissions here.
        </AlertBanner>
      )}

      {errorBanner && (
        <AlertBanner
          variant="danger"
          onDismiss={() => setErrorBanner(null)}
        >
          {errorBanner}
        </AlertBanner>
      )}

      {/* Summary KPI cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="py-4">
            <p className="text-xs font-medium text-muted">Total submissions</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
              {data.summary.total_count}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <p className="text-xs font-medium text-muted">Needs review</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
              {data.summary.new_count}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <p className="text-xs font-medium text-muted">Planned / Shipped</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
              {data.summary.planned_count} / {data.summary.shipped_count}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <p className="text-xs font-medium text-muted">Average rating</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
              {data.summary.average_rating !== null
                ? `${data.summary.average_rating} / 5`
                : "No ratings"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filters + Submissions */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <CardTitle>Submitted feedback</CardTitle>
              <CardDescription>
                Showing {data.items.length} of {data.total} matching
                submission(s).
              </CardDescription>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const nextQ = searchInput.trim();
                  setAppliedQuery(nextQ);
                  void refreshFeedback(statusFilter, categoryFilter, nextQ);
                }}
                className="flex items-end gap-1.5 sm:col-span-2"
              >
                <div className="min-w-0 flex-1">
                  <Input
                    label="Search email or message"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="user@example.com or keyword..."
                  />
                </div>
                <Button type="submit" variant="secondary" size="sm">
                  Search
                </Button>
              </form>
              <Select
                label="Status"
                value={statusFilter}
                onChange={(e) => {
                  const next = e.target.value as "all" | BetaFeedbackStatus;
                  setStatusFilter(next);
                  void refreshFeedback(next, categoryFilter, appliedQuery);
                }}
              >
                <option value="all">All statuses</option>
                <option value="new">New</option>
                <option value="reviewed">Reviewed</option>
                <option value="planned">Planned</option>
                <option value="shipped">Shipped</option>
                <option value="archived">Archived</option>
              </Select>
              <Select
                label="Category"
                value={categoryFilter}
                onChange={(e) => {
                  const next = e.target.value as "all" | BetaFeedbackCategory;
                  setCategoryFilter(next);
                  void refreshFeedback(statusFilter, next, appliedQuery);
                }}
              >
                <option value="all">All categories</option>
                <option value="early_access">Early access request</option>
                <option value="bug">Bug report</option>
                <option value="feature">Feature idea</option>
                <option value="ux">UX &amp; design</option>
                <option value="general">General feedback</option>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {data.items.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">
              No beta feedback submissions match these filters yet.
            </p>
          ) : (
            <div className="space-y-3">
              {data.items.map((item) => {
                const resolvedUserId = item.user_id ?? item.matched_user_id ?? null;
                const followUpHref =
                  resolvedUserId && item.reply_email
                    ? `/operator/email?userId=${encodeURIComponent(resolvedUserId)}&email=${encodeURIComponent(item.reply_email)}&subject=${encodeURIComponent(item.category === "early_access" ? "Your Gateward early beta access request" : "Thanks for your Gateward Beta feedback")}`
                    : null;
                const viewUserHref = item.reply_email
                  ? `/operator/users?q=${encodeURIComponent(item.reply_email)}`
                  : null;

                return (
                  <div
                    key={item.id}
                    className="space-y-3 rounded-xl border border-border bg-canvas p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={getStatusBadgeVariant(item.status)}
                          size="sm"
                        >
                          {STATUS_LABELS[item.status]}
                        </Badge>
                        <Badge variant="neutral" size="sm">
                          {CATEGORY_LABELS[item.category]}
                        </Badge>
                        {item.rating !== null && (
                          <Badge variant="neutral" size="sm">
                            {item.rating} / 5 stars
                          </Badge>
                        )}
                        {item.plan_tier && (
                          <Badge variant="neutral" size="sm">
                            {item.plan_tier}
                          </Badge>
                        )}
                      </div>
                      <span className="text-xs text-muted">
                        {formatShortTimestamp(item.created_at)}
                      </span>
                    </div>

                    <p className="whitespace-pre-line text-sm leading-relaxed text-fg">
                      {item.message}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-secondary">
                      <span>
                        From:{" "}
                        <strong className="font-medium text-fg">
                          {item.reply_email ?? "Anonymous visitor"}
                        </strong>
                      </span>
                      {item.page_path && (
                        <span>
                          Page:{" "}
                          <code className="font-mono text-fg">
                            {item.page_path}
                          </code>
                        </span>
                      )}
                    </div>

                    {item.operator_note && (
                      <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-fg-secondary">
                        <strong className="font-semibold text-fg">
                          Sentinel note:
                        </strong>{" "}
                        {item.operator_note}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => openTriageModal(item)}
                      >
                        Update status &amp; note
                      </Button>
                      {viewUserHref && (
                        <Link
                          href={viewUserHref}
                          className={buttonStyles({
                            variant: "outline",
                            size: "sm",
                          })}
                        >
                          View user
                        </Link>
                      )}
                      {followUpHref && (
                        <Link
                          href={followUpHref}
                          className={buttonStyles({
                            variant: "ghost",
                            size: "sm",
                          })}
                        >
                          <MailIcon className="h-3.5 w-3.5" />
                          <span>Follow up in Email Broadcasts</span>
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Triage Modal */}
      <Modal
        isOpen={Boolean(editingItem)}
        onClose={() => {
          if (!savingEdit) setEditingItem(null);
        }}
        eyebrow="Beta Feedback Triage"
        title="Update feedback status"
        description="Track whether this tester submission has been reviewed, planned, or shipped."
        preventClose={savingEdit}
      >
        {editingItem && (
          <form onSubmit={handleSaveTriage} className="space-y-4">
            <Input
              label="Submitted by"
              type="text"
              readOnly
              value={editingItem.reply_email ?? "Anonymous visitor"}
            />
            <Select
              label="Status"
              value={editStatus}
              onChange={(e) =>
                setEditStatus(e.target.value as BetaFeedbackStatus)
              }
            >
              <option value="new">New</option>
              <option value="reviewed">Reviewed</option>
              <option value="planned">Planned</option>
              <option value="shipped">Shipped</option>
              <option value="archived">Archived</option>
            </Select>
            <Textarea
              label="Internal operator note (optional)"
              rows={4}
              maxLength={1000}
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              placeholder="Fixed in commit ..., or follow-up notes..."
            />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={savingEdit}
                onClick={() => setEditingItem(null)}
                className="w-full sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={savingEdit}
                className="w-full sm:w-auto"
              >
                Save update
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
