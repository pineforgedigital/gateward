"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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
  Input,
  Modal,
  SectionHeader,
  Select,
  Textarea,
  useToast,
} from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import { formatBytes, formatShortTimestamp } from "@/lib/operator/format";
import type {
  OperatorUserSortParam,
  OperatorUserSummary,
  OperatorUsersListResult,
  OperatorUserTagParam,
} from "@/lib/operator/service";

interface OperatorUsersConsoleProps {
  currentOperatorId: string;
  initialOperators?: readonly OperatorUserSummary[];
  initialData: OperatorUsersListResult;
  initialQuery?: string;
}

type PlanFilter = "all" | PlanTier;
type StatusFilter = "all" | "active" | "suspended" | "unverified";
type TagFilter = OperatorUserTagParam;
type SortOption = OperatorUserSortParam;

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatPlanLabel(tier: PlanTier): string {
  if (tier === "pro") return "Pro";
  if (tier === "team") return "Team";
  return "Free";
}

function formatEmailStatusSuffix(
  payload?: {
    email_notified?: boolean;
    email_queued?: boolean;
    email_error?: string | null;
  } | null,
): string {
  if (!payload) return "";
  if (payload.email_notified) {
    return " Notification email delivered.";
  }
  if (payload.email_queued) {
    return payload.email_error
      ? ` Notification email queued for retry (${payload.email_error}).`
      : " Notification email queued for retry.";
  }
  if (payload.email_error) {
    return ` Email failed: ${payload.email_error}`;
  }
  return "";
}

export function OperatorUsersConsole({
  currentOperatorId,
  initialOperators = [],
  initialData,
  initialQuery = "",
}: OperatorUsersConsoleProps) {
  const router = useRouter();
  const toast = useToast();
  const [operators, setOperators] =
    useState<readonly OperatorUserSummary[]>(initialOperators);
  const [data, setData] = useState<OperatorUsersListResult>(initialData);
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [appliedSearch, setAppliedSearch] = useState(initialQuery);
  const [planFilter, setPlanFilter] = useState<PlanFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [tagFilter, setTagFilter] = useState<TagFilter>("all");
  const [sortOption, setSortOption] = useState<SortOption>("newest");
  const [loading, setLoading] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [rowBusyAction, setRowBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  // Plan Override Modal state
  const [overrideUser, setOverrideUser] = useState<OperatorUserSummary | null>(
    null,
  );
  const [overrideTier, setOverrideTier] = useState<"" | PlanTier>("");
  const [overrideExpiresLocal, setOverrideExpiresLocal] = useState("");
  const [overrideNote, setOverrideNote] = useState("");
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [overrideError, setOverrideError] = useState<string | null>(null);

  // Suspend Modal state
  const [suspendUser, setSuspendUser] = useState<OperatorUserSummary | null>(
    null,
  );
  const [suspendReason, setSuspendReason] = useState("");
  const [suspendBusy, setSuspendBusy] = useState(false);
  const [suspendError, setSuspendError] = useState<string | null>(null);

  // Delete Modal state
  const [deleteUser, setDeleteUser] = useState<OperatorUserSummary | null>(
    null,
  );
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Reset TOTP MFA Modal state
  const [resetMfaUser, setResetMfaUser] = useState<OperatorUserSummary | null>(
    null,
  );
  const [resetMfaReason, setResetMfaReason] = useState("");
  const [resetMfaBusy, setResetMfaBusy] = useState(false);
  const [resetMfaError, setResetMfaError] = useState<string | null>(null);
  const [pendingStepUpAction, setPendingStepUpAction] = useState<
    | { kind: "delete" }
    | { kind: "reset-mfa" }
    | { kind: "verify-email"; user: OperatorUserSummary }
    | { kind: "plan-override" }
    | { kind: "suspend" }
    | null
  >(null);
  const [stepUpOpen, setStepUpOpen] = useState(false);

  async function fetchUsers(params: {
    q: string;
    plan: PlanFilter;
    status: StatusFilter;
    tag: TagFilter;
    sort: SortOption;
    offset: number;
  }) {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorBanner(null);
    try {
      const qs = new URLSearchParams();
      if (params.q.trim()) qs.set("q", params.q.trim());
      qs.set("plan", params.plan);
      qs.set("status", params.status);
      qs.set("tag", params.tag);
      qs.set("sort", params.sort);
      qs.set("exclude_operators", "true");
      qs.set("limit", String(data.limit));
      qs.set("offset", String(params.offset));

      const res = await fetch(`/api/operator/users?${qs.toString()}`, {
        cache: "no-store",
      });
      const payload = (await res.json().catch(() => null)) as
        | (OperatorUsersListResult & {
            ok?: boolean;
            operators?: readonly OperatorUserSummary[];
            code?: string;
            error?: string;
          })
        | null;
      if (seq !== fetchSeqRef.current) return;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/users")
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to load users.");
      }

      if (payload.operators) {
        setOperators(payload.operators);
      }
      setData({
        users: payload.users,
        total: payload.total,
        limit: payload.limit,
        offset: payload.offset,
      });
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to fetch user directory.",
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }

  async function refreshCurrentPage() {
    await fetchUsers({
      q: appliedSearch,
      plan: planFilter,
      status: statusFilter,
      tag: tagFilter,
      sort: sortOption,
      offset: data.offset,
    });
  }

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nextQ = searchInput.trim();
    setAppliedSearch(nextQ);
    await fetchUsers({
      q: nextQ,
      plan: planFilter,
      status: statusFilter,
      tag: tagFilter,
      sort: sortOption,
      offset: 0,
    });
  }

  async function handlePlanChange(nextPlan: PlanFilter) {
    setPlanFilter(nextPlan);
    await fetchUsers({
      q: appliedSearch,
      plan: nextPlan,
      status: statusFilter,
      tag: tagFilter,
      sort: sortOption,
      offset: 0,
    });
  }

  async function handleStatusChange(nextStatus: StatusFilter) {
    setStatusFilter(nextStatus);
    await fetchUsers({
      q: appliedSearch,
      plan: planFilter,
      status: nextStatus,
      tag: tagFilter,
      sort: sortOption,
      offset: 0,
    });
  }

  async function handleTagChange(nextTag: TagFilter) {
    setTagFilter(nextTag);
    await fetchUsers({
      q: appliedSearch,
      plan: planFilter,
      status: statusFilter,
      tag: nextTag,
      sort: sortOption,
      offset: 0,
    });
  }

  async function handleSortChange(nextSort: SortOption) {
    setSortOption(nextSort);
    await fetchUsers({
      q: appliedSearch,
      plan: planFilter,
      status: statusFilter,
      tag: tagFilter,
      sort: nextSort,
      offset: 0,
    });
  }

  async function handleVerifyEmail(user: OperatorUserSummary) {
    setRowBusyId(user.id);
    setRowBusyAction("verify");
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/operator/users/${encodeURIComponent(user.id)}/verify-email`,
        { method: "POST" },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        email_notified?: boolean;
        email_queued?: boolean;
        email_error?: string | null;
        code?: string;
        error?: string;
      } | null;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/users")
      ) {
        return;
      }
      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpAction({ kind: "verify-email", user });
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to verify email.");
      }
      toast.success(
        "Email marked verified",
        `${user.email}${formatEmailStatusSuffix(payload)}`,
      );
      await refreshCurrentPage();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Unable to verify email.",
      );
    } finally {
      setRowBusyId(null);
      setRowBusyAction(null);
    }
  }

  async function handleRevokeSessions(user: OperatorUserSummary) {
    setRowBusyId(user.id);
    setRowBusyAction("revoke");
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/operator/users/${encodeURIComponent(user.id)}/revoke-sessions`,
        { method: "POST" },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        revoked_count?: number;
        email_notified?: boolean;
        email_queued?: boolean;
        email_error?: string | null;
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to revoke sessions.");
      }
      toast.success(
        "Sessions revoked",
        `Revoked ${payload.revoked_count ?? 0} active session(s) for ${user.email}.${formatEmailStatusSuffix(payload)}`,
      );
      await refreshCurrentPage();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Unable to revoke sessions.",
      );
    } finally {
      setRowBusyId(null);
      setRowBusyAction(null);
    }
  }

  async function handleUnsuspend(user: OperatorUserSummary) {
    setRowBusyId(user.id);
    setRowBusyAction("unsuspend");
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/operator/users/${encodeURIComponent(user.id)}/unsuspend`,
        { method: "POST" },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        email_notified?: boolean;
        email_queued?: boolean;
        email_error?: string | null;
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to unsuspend user.");
      }
      toast.success(
        "User unsuspended",
        `${user.email}${formatEmailStatusSuffix(payload)}`,
      );
      await refreshCurrentPage();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Unable to unsuspend user.",
      );
    } finally {
      setRowBusyId(null);
      setRowBusyAction(null);
    }
  }

  function openOverrideModal(user: OperatorUserSummary) {
    setOverrideUser(user);
    setOverrideTier(user.plan_override_tier ?? "");
    setOverrideExpiresLocal(
      toDatetimeLocalValue(user.plan_override_expires_at),
    );
    setOverrideNote(user.plan_override_note ?? "");
    setOverrideError(null);
  }

  async function executeSubmitOverride() {
    if (!overrideUser) return;
    setOverrideBusy(true);
    setOverrideError(null);
    try {
      let expiresIso: string | null = null;
      if (overrideTier && overrideExpiresLocal.trim().length > 0) {
        const parsed = new Date(overrideExpiresLocal);
        if (Number.isNaN(parsed.getTime())) {
          throw new Error("Invalid expiration date.");
        }
        expiresIso = parsed.toISOString();
      }

      const body =
        overrideTier === ""
          ? { tier: null, expires_at: null, note: null }
          : {
              tier: overrideTier,
              expires_at: expiresIso,
              note: overrideNote.trim() || null,
            };

      const res = await fetch(
        `/api/operator/users/${encodeURIComponent(overrideUser.id)}/plan-override`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        email_notified?: boolean;
        email_queued?: boolean;
        email_error?: string | null;
        code?: string;
        error?: string;
      } | null;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/users")
      ) {
        return;
      }
      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpAction({ kind: "plan-override" });
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to update plan override.");
      }

      toast.success(
        overrideTier === "" ? "Plan override cleared" : "Plan override saved",
        `${overrideUser.email}${formatEmailStatusSuffix(payload)}`,
      );
      setOverrideUser(null);
      await refreshCurrentPage();
    } catch (err) {
      setOverrideError(
        err instanceof Error ? err.message : "Failed to save plan override.",
      );
    } finally {
      setOverrideBusy(false);
    }
  }

  async function handleSubmitOverride(e: React.FormEvent) {
    e.preventDefault();
    await executeSubmitOverride();
  }

  function openSuspendModal(user: OperatorUserSummary) {
    setSuspendUser(user);
    setSuspendReason("");
    setSuspendError(null);
  }

  async function executeSubmitSuspend() {
    if (!suspendUser) return;
    setSuspendBusy(true);
    setSuspendError(null);
    try {
      const res = await fetch(
        `/api/operator/users/${encodeURIComponent(suspendUser.id)}/suspend`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: suspendReason.trim() }),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        email_notified?: boolean;
        email_queued?: boolean;
        email_error?: string | null;
        code?: string;
        error?: string;
      } | null;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/users")
      ) {
        return;
      }
      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpAction({ kind: "suspend" });
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to suspend account.");
      }

      toast.success(
        "Account suspended",
        `${suspendUser.email} sessions revoked and blocked from login.${formatEmailStatusSuffix(payload)}`,
      );
      setSuspendUser(null);
      await refreshCurrentPage();
    } catch (err) {
      setSuspendError(
        err instanceof Error ? err.message : "Failed to suspend account.",
      );
    } finally {
      setSuspendBusy(false);
    }
  }

  async function handleSubmitSuspend(e: React.FormEvent) {
    e.preventDefault();
    await executeSubmitSuspend();
  }

  function openDeleteModal(user: OperatorUserSummary) {
    setDeleteUser(user);
    setDeleteConfirmEmail("");
    setDeleteReason("");
    setDeleteError(null);
  }

  async function executeDeleteUser() {
    if (!deleteUser) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(
        `/api/operator/users/${encodeURIComponent(deleteUser.id)}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            confirmEmail: deleteConfirmEmail.trim(),
            reason: deleteReason.trim(),
          }),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        purged_transfers?: number;
        purged_rooms?: number;
        closed_dropboxes?: number;
        email_notified?: boolean;
        email_queued?: boolean;
        email_error?: string | null;
        error?: string;
        code?: string;
      } | null;
      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpAction({ kind: "delete" });
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to delete user.");
      }

      toast.success(
        "User deleted & storage purged",
        `Removed ${deleteUser.email} (${payload.purged_transfers ?? 0} transfers, ${payload.purged_rooms ?? 0} rooms, ${payload.closed_dropboxes ?? 0} file requests).${formatEmailStatusSuffix(payload)}`,
      );
      setDeleteUser(null);
      await fetchUsers({
        q: appliedSearch,
        plan: planFilter,
        status: statusFilter,
        tag: tagFilter,
        sort: sortOption,
        offset:
          data.users.length <= 1 && data.offset > 0
            ? Math.max(0, data.offset - data.limit)
            : data.offset,
      });
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete account.",
      );
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleSubmitDelete(e: React.FormEvent) {
    e.preventDefault();
    await executeDeleteUser();
  }

  function openResetMfaModal(user: OperatorUserSummary) {
    setResetMfaUser(user);
    setResetMfaReason("");
    setResetMfaError(null);
  }

  async function executeResetMfa() {
    if (!resetMfaUser) return;
    setResetMfaBusy(true);
    setResetMfaError(null);
    try {
      const res = await fetch(
        `/api/operator/users/${encodeURIComponent(resetMfaUser.id)}/reset-mfa`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: resetMfaReason.trim() }),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        revoked_sessions?: number;
        revoked_api_keys?: number;
        email_notified?: boolean;
        error?: string;
        code?: string;
      } | null;
      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpAction({ kind: "reset-mfa" });
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to reset TOTP MFA.");
      }

      toast.success(
        "Authenticator MFA reset",
        `Cleared TOTP for ${resetMfaUser.email} (${payload.revoked_sessions ?? 0} sessions & ${payload.revoked_api_keys ?? 0} API keys revoked).${payload.email_notified ? " Notification email sent." : ""}`,
      );
      setResetMfaUser(null);
      await fetchUsers({
        q: appliedSearch,
        plan: planFilter,
        status: statusFilter,
        tag: tagFilter,
        sort: sortOption,
        offset: data.offset,
      });
    } catch (err) {
      setResetMfaError(
        err instanceof Error ? err.message : "Failed to reset TOTP MFA.",
      );
    } finally {
      setResetMfaBusy(false);
    }
  }

  async function handleSubmitResetMfa(e: React.FormEvent) {
    e.preventDefault();
    await executeResetMfa();
  }

  const pageStart = data.total === 0 ? 0 : data.offset + 1;
  const pageEnd = Math.min(data.offset + data.users.length, data.total);

  function renderUserRow(user: OperatorUserSummary) {
    const isSelf = user.id === currentOperatorId;
    const isProtectedOperator = isSelf || Boolean(user.is_operator);
    const busy = rowBusyId === user.id || loading;
    const feedbackCount = user.feedback_count ?? 0;

    return (
      <tr key={user.id} className="align-top">
        <td className="px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-fg">{user.email}</span>
            {user.is_operator && (
              <Badge variant="accent" size="sm">
                Operator
              </Badge>
            )}
            {isSelf && (
              <Badge variant="accent" size="sm">
                You
              </Badge>
            )}
            {user.signed_up_during_beta && (
              <Badge variant="accent" size="sm">
                Beta
              </Badge>
            )}
            {feedbackCount > 0 && (
              <Link
                href={`/operator/feedback?q=${encodeURIComponent(user.email)}`}
                title="View this user's feedback submissions in Sentinel"
              >
                <Badge variant="success" size="sm">
                  {feedbackCount > 1
                    ? `Feedback · ${feedbackCount}`
                    : "Feedback"}
                </Badge>
              </Link>
            )}
          </div>
          <p className="mt-0.5 font-mono text-muted">{user.id}</p>
        </td>

        <td className="px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant={
                user.effective_plan_tier === "team"
                  ? "accent"
                  : user.effective_plan_tier === "pro"
                    ? "accent"
                    : "neutral"
              }
            >
              {formatPlanLabel(user.effective_plan_tier)}
            </Badge>
            {user.plan_override_tier && (
              <Badge variant="warning">Override</Badge>
            )}
          </div>
          {user.plan_override_tier && (
            <p className="mt-1 text-muted">
              Base: {formatPlanLabel(user.plan_tier)} · Until:{" "}
              {user.plan_override_expires_at
                ? formatShortTimestamp(user.plan_override_expires_at)
                : "No expiry"}
            </p>
          )}
          {user.plan_override_note && (
            <p className="mt-0.5 max-w-xs truncate text-muted">
              Note: {user.plan_override_note}
            </p>
          )}
        </td>

        <td className="px-4 py-3">
          {user.suspended_at ? (
            <div className="space-y-1">
              <Badge variant="danger">Suspended</Badge>
              {user.suspended_reason && (
                <p className="max-w-xs text-danger-fg">
                  {user.suspended_reason}
                </p>
              )}
            </div>
          ) : !user.email_verified_at ? (
            <Badge variant="warning">Unverified</Badge>
          ) : (
            <Badge variant="success">Active</Badge>
          )}
          {user.totp_enabled && (
            <div className="mt-1">
              <Badge variant="neutral">TOTP MFA</Badge>
            </div>
          )}
        </td>

        <td className="px-4 py-3 text-fg-secondary">
          <p className="font-medium tabular-nums text-fg">
            {formatBytes(user.active_storage_bytes)}
          </p>
          <p className="mt-0.5 tabular-nums text-muted">
            {user.active_transfer_count} links · {user.active_room_count} rooms
            · {user.active_session_count} sessions
          </p>
        </td>

        <td className="px-4 py-3 font-mono text-muted">
          <p>{user.billing_customer_id ?? "—"}</p>
          {user.billing_subscription_id && (
            <p className="mt-0.5">{user.billing_subscription_id}</p>
          )}
        </td>

        <td className="px-4 py-3 whitespace-nowrap text-muted">
          {formatShortTimestamp(user.created_at)}
        </td>

        <td className="px-4 py-3 text-right">
          <div className="flex flex-wrap justify-end gap-1.5">
            {!user.email_verified_at && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                loading={rowBusyId === user.id && rowBusyAction === "verify"}
                onClick={() => void handleVerifyEmail(user)}
              >
                Verify Email
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => openOverrideModal(user)}
            >
              Override Plan
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                busy ||
                user.active_session_count === 0 ||
                (Boolean(user.is_operator) && !isSelf)
              }
              loading={rowBusyId === user.id && rowBusyAction === "revoke"}
              onClick={() => void handleRevokeSessions(user)}
            >
              {isSelf ? "Revoke Other Sessions" : "Revoke Sessions"}
            </Button>
            {!isProtectedOperator && user.totp_enabled && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => openResetMfaModal(user)}
              >
                Reset TOTP
              </Button>
            )}
            {user.suspended_at ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || isSelf}
                loading={rowBusyId === user.id && rowBusyAction === "unsuspend"}
                onClick={() => void handleUnsuspend(user)}
              >
                Unsuspend
              </Button>
            ) : (
              !isProtectedOperator && (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={() => openSuspendModal(user)}
                >
                  Suspend
                </Button>
              )
            )}
            {!isProtectedOperator && (
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => openDeleteModal(user)}
              >
                Delete
              </Button>
            )}
          </div>
        </td>
      </tr>
    );
  }

  const exportQs = new URLSearchParams();
  if (appliedSearch.trim()) exportQs.set("q", appliedSearch.trim());
  exportQs.set("plan", planFilter);
  exportQs.set("status", statusFilter);
  exportQs.set("tag", tagFilter);
  exportQs.set("sort", sortOption);
  exportQs.set("exclude_operators", "true");
  const exportCsvHref = `/api/operator/users/export?${exportQs.toString()}`;

  return (
    <div className="space-y-6">
      <SectionHeader
        as="h1"
        eyebrow="Gateward Sentinel"
        title="Users & Billing Controls"
        description="Search accounts by email or UUID, filter beta signups and feedback submitters, apply non-destructive plan overrides, or suspend abusive accounts without accessing encrypted user data."
      />

      {operators.length > 0 && (
        <Card>
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle>Operator accounts</CardTitle>
              <CardDescription>
                Allowlisted Sentinel administrators are pinned here and kept
                separate from standard directory pagination and filters.
              </CardDescription>
            </div>
            <Badge variant="accent" size="sm">
              {operators.length} pinned
            </Badge>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="min-w-full divide-y divide-border text-left text-xs">
                <thead className="bg-elevated/60 text-muted">
                  <tr>
                    <th className="px-4 py-3 font-medium">Account</th>
                    <th className="px-4 py-3 font-medium">Plan &amp; override</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Active usage</th>
                    <th className="px-4 py-3 font-medium">Stripe IDs</th>
                    <th className="px-4 py-3 font-medium">Created</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  {operators.map(renderUserRow)}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>User directory</CardTitle>
            <CardDescription>
              Displaying metadata only: email, beta &amp; feedback tags, plan
              tier, verification/suspension status, Stripe customer IDs, and
              aggregate active counts.
            </CardDescription>
          </div>
          <a
            href={exportCsvHref}
            className="inline-flex shrink-0 items-center rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-fg hover:border-accent/40"
          >
            Export CSV
          </a>
        </CardHeader>
        <CardContent className="space-y-4">
          {errorBanner && (
            <AlertBanner variant="danger" title="User action error">
              <p>{errorBanner}</p>
            </AlertBanner>
          )}

          {/* Filters */}
          <form onSubmit={handleSearchSubmit} className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1">
                <Input
                  id="operator-user-search"
                  label="Search email or user ID"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="alice@example.com or UUID..."
                />
              </div>
              <Button type="submit" size="sm" loading={loading}>
                Search
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Select
                id="operator-user-plan-filter"
                label="Effective plan"
                value={planFilter}
                onChange={(e) =>
                  void handlePlanChange(e.target.value as PlanFilter)
                }
              >
                <option value="all">All plans</option>
                <option value="free">Free</option>
                <option value="pro">Pro</option>
                <option value="team">Team</option>
              </Select>
              <Select
                id="operator-user-status-filter"
                label="Status"
                value={statusFilter}
                onChange={(e) =>
                  void handleStatusChange(e.target.value as StatusFilter)
                }
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="unverified">Unverified</option>
                <option value="suspended">Suspended</option>
              </Select>
              <Select
                id="operator-user-tag-filter"
                label="Tag"
                value={tagFilter}
                onChange={(e) =>
                  void handleTagChange(e.target.value as TagFilter)
                }
              >
                <option value="all">All tags</option>
                <option value="beta">Beta signups</option>
                <option value="feedback">Submitted feedback</option>
                <option value="beta_feedback">Beta + feedback</option>
                <option value="override">Plan override</option>
                <option value="mfa">TOTP MFA</option>
                <option value="active_senders">Active senders</option>
              </Select>
              <Select
                id="operator-user-sort"
                label="Sort by"
                value={sortOption}
                onChange={(e) =>
                  void handleSortChange(e.target.value as SortOption)
                }
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="most_feedback">Most feedback</option>
                <option value="most_transfers">Most active transfers</option>
                <option value="most_storage">Most active storage</option>
              </Select>
            </div>
          </form>

          {/* User Table */}
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full divide-y divide-border text-left text-xs">
              <thead className="bg-elevated/60 text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Account</th>
                  <th className="px-4 py-3 font-medium">Plan &amp; override</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Active usage</th>
                  <th className="px-4 py-3 font-medium">Stripe IDs</th>
                  <th className="px-4 py-3 font-medium">Created</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {data.users.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-8 text-center text-sm text-muted"
                    >
                      No users match the current search or filter criteria.
                    </td>
                  </tr>
                ) : (
                  data.users.map(renderUserRow)
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-muted">
            <span>
              Showing {pageStart}–{pageEnd} of {data.total} users
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || data.offset <= 0}
                onClick={() =>
                  void fetchUsers({
                    q: appliedSearch,
                    plan: planFilter,
                    status: statusFilter,
                    tag: tagFilter,
                    sort: sortOption,
                    offset: Math.max(0, data.offset - data.limit),
                  })
                }
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || data.offset + data.limit >= data.total}
                onClick={() =>
                  void fetchUsers({
                    q: appliedSearch,
                    plan: planFilter,
                    status: statusFilter,
                    tag: tagFilter,
                    sort: sortOption,
                    offset: data.offset + data.limit,
                  })
                }
              >
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Plan Override Modal */}
      <Modal
        isOpen={Boolean(overrideUser)}
        onClose={() => {
          if (!overrideBusy) setOverrideUser(null);
        }}
        title="Override effective plan tier"
        description={
          overrideUser
            ? `Comp or override ${overrideUser.email} without mutating Stripe billing records.`
            : undefined
        }
        preventClose={overrideBusy}
      >
        <form onSubmit={handleSubmitOverride} className="space-y-4">
          {overrideError && (
            <AlertBanner variant="danger" title="Override failed">
              <p>{overrideError}</p>
            </AlertBanner>
          )}
          <Select
            id="plan-override-tier"
            label="Override tier"
            value={overrideTier}
            onChange={(e) => setOverrideTier(e.target.value as "" | PlanTier)}
          >
            <option value="">None (use Stripe / base plan)</option>
            <option value="free">Free</option>
            <option value="pro">Pro</option>
            <option value="team">Team</option>
          </Select>

          {overrideTier !== "" && (
            <>
              <Input
                id="plan-override-expires"
                type="datetime-local"
                label="Expiration (optional)"
                hint="Leave blank for a non-expiring override."
                value={overrideExpiresLocal}
                onChange={(e) => setOverrideExpiresLocal(e.target.value)}
              />
              <Input
                id="plan-override-note"
                label="Operator note (optional)"
                maxLength={240}
                value={overrideNote}
                onChange={(e) => setOverrideNote(e.target.value)}
                placeholder="e.g. Support escalation comp, 30 days"
              />
            </>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={overrideBusy}
              onClick={() => setOverrideUser(null)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={overrideBusy}>
              {overrideTier === "" ? "Clear override" : "Save override"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Suspend User Modal */}
      <Modal
        isOpen={Boolean(suspendUser)}
        onClose={() => {
          if (!suspendBusy) setSuspendUser(null);
        }}
        title="Suspend account"
        description={
          suspendUser
            ? `Suspending ${suspendUser.email} revokes all active sessions immediately and blocks password and passkey sign-in.`
            : undefined
        }
        preventClose={suspendBusy}
      >
        <form onSubmit={handleSubmitSuspend} className="space-y-4">
          {suspendError && (
            <AlertBanner variant="danger" title="Suspension failed">
              <p>{suspendError}</p>
            </AlertBanner>
          )}
          <Textarea
            id="suspend-reason-input"
            label="Suspension reason"
            required
            minLength={3}
            maxLength={400}
            rows={3}
            value={suspendReason}
            onChange={(e) => setSuspendReason(e.target.value)}
            placeholder="Describe why this account is being suspended (logged to governance audit trail)..."
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={suspendBusy}
              onClick={() => setSuspendUser(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={suspendBusy}
            >
              Suspend account
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete User Modal */}
      <Modal
        isOpen={Boolean(deleteUser)}
        onClose={() => {
          if (!deleteBusy) setDeleteUser(null);
        }}
        title="Permanently delete user & purge ciphertext"
        description={
          deleteUser
            ? `This permanently deletes ${deleteUser.email}, destroys all active transfers, Client Rooms, and File Requests, and purges stored ciphertexts from object storage.`
            : undefined
        }
        preventClose={deleteBusy}
      >
        <form onSubmit={handleSubmitDelete} className="space-y-4">
          {deleteError && (
            <AlertBanner variant="danger" title="Deletion failed">
              <p>{deleteError}</p>
            </AlertBanner>
          )}
          <Input
            id="delete-confirm-email"
            label={
              deleteUser
                ? `Type ${deleteUser.email} to confirm`
                : "Confirm email"
            }
            required
            value={deleteConfirmEmail}
            onChange={(e) => setDeleteConfirmEmail(e.target.value)}
            placeholder={deleteUser?.email ?? ""}
          />
          <Textarea
            id="delete-reason-input"
            label="Audit reason"
            required
            minLength={3}
            maxLength={400}
            rows={2}
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
            placeholder="e.g. Verified account deletion request or confirmed abuse takedown"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deleteBusy}
              onClick={() => setDeleteUser(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={deleteBusy}
              disabled={
                !deleteUser ||
                deleteConfirmEmail.trim().toLowerCase() !==
                  deleteUser.email.toLowerCase() ||
                deleteReason.trim().length < 3
              }
            >
              Delete account
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(resetMfaUser)}
        onClose={() => {
          if (!resetMfaBusy) setResetMfaUser(null);
        }}
        title="Reset user authenticator app MFA"
        description={
          resetMfaUser
            ? `Disable TOTP authenticator MFA and backup codes for ${resetMfaUser.email}. All active sessions and API keys are immediately revoked, and a security notice email is sent. Passwords and client encryption keys remain untouched.`
            : undefined
        }
        preventClose={resetMfaBusy}
      >
        <form
          onSubmit={(e) => void handleSubmitResetMfa(e)}
          className="space-y-4"
        >
          {resetMfaError && (
            <AlertBanner variant="danger">{resetMfaError}</AlertBanner>
          )}
          <Textarea
            id="reset-mfa-reason-input"
            label="Support / verification reason"
            required
            minLength={3}
            maxLength={300}
            rows={2}
            value={resetMfaReason}
            onChange={(e) => setResetMfaReason(e.target.value)}
            placeholder="e.g. Support-verified device loss without backup codes"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={resetMfaBusy}
              onClick={() => setResetMfaUser(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={resetMfaBusy}
              disabled={!resetMfaUser || resetMfaReason.trim().length < 3}
            >
              Confirm Reset TOTP
            </Button>
          </div>
        </form>
      </Modal>

      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => {
          setStepUpOpen(false);
          setPendingStepUpAction(null);
        }}
        actionDescription={
          pendingStepUpAction?.kind === "reset-mfa"
            ? "Confirm your operator Passkey identity before resetting a user's TOTP MFA and revoking their active sessions."
            : pendingStepUpAction?.kind === "suspend"
              ? "Confirm your operator identity before suspending this account and revoking its active sessions and API keys."
              : pendingStepUpAction?.kind === "plan-override"
                ? "Confirm your operator identity before applying or clearing a manual plan tier override."
                : pendingStepUpAction?.kind === "verify-email"
                  ? "Confirm your operator identity before manually marking this user's email address as verified."
                  : "Confirm your operator identity before permanently deleting a user account and purging all associated ciphertext."
        }
        onVerified={async () => {
          const action = pendingStepUpAction;
          setStepUpOpen(false);
          setPendingStepUpAction(null);
          if (action?.kind === "reset-mfa") {
            await executeResetMfa();
          } else if (action?.kind === "suspend") {
            await executeSubmitSuspend();
          } else if (action?.kind === "plan-override") {
            await executeSubmitOverride();
          } else if (action?.kind === "verify-email") {
            await handleVerifyEmail(action.user);
          } else if (action?.kind === "delete") {
            await executeDeleteUser();
          }
        }}
      />
    </div>
  );
}
