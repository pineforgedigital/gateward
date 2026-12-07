"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { redirectIfOperatorUnlockRequired } from "@/components/operator/operator-fetch";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Modal,
  SectionHeader,
  Select,
  useToast,
} from "@/components/ui";
import {
  formatRelativeDuration,
  formatShortTimestamp,
} from "@/lib/operator/format";
import type { OperatorQueuesData } from "@/lib/operator/phase2-service";
import type { OperatorJobStatusFilter } from "@/lib/operator/validation";

interface OperatorQueuesConsoleProps {
  initialData: OperatorQueuesData;
}

const JOB_TYPE_OPTIONS = [
  "reaper.sweep",
  "webhooks.dispatch",
  "email.send",
  "reminder.send",
] as const;

function badgeVariantForJobStatus(
  status: string,
): "neutral" | "accent" | "success" | "warning" | "danger" | "info" {
  if (status === "completed") return "success";
  if (status === "running") return "info";
  if (status === "pending") return "accent";
  if (status === "failed") return "warning";
  if (status === "dead_letter") return "danger";
  return "neutral";
}

export function OperatorQueuesConsole({
  initialData,
}: OperatorQueuesConsoleProps) {
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<OperatorQueuesData>(initialData);
  const [statusFilter, setStatusFilter] =
    useState<OperatorJobStatusFilter>("all");
  const [jobTypeFilter, setJobTypeFilter] = useState("all");
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [retryAllModalOpen, setRetryAllModalOpen] = useState(false);
  const fetchSeqRef = useRef(0);

  async function fetchQueues(params: {
    status: OperatorJobStatusFilter;
    jobType: string;
    offset: number;
  }) {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorBanner(null);
    try {
      const qs = new URLSearchParams({
        status: params.status,
        job_type: params.jobType,
        limit: String(data.limit),
        offset: String(params.offset),
      });
      const res = await fetch(`/api/operator/queues?${qs.toString()}`, {
        cache: "no-store",
      });
      const payload = (await res.json().catch(() => null)) as
        | (OperatorQueuesData & { ok?: boolean; code?: string; error?: string })
        | null;
      if (seq !== fetchSeqRef.current) return;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/queues")
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to load worker queues.");
      }

      setData({
        server_time: payload.server_time,
        summary: payload.summary,
        jobs: payload.jobs,
        total: payload.total,
        limit: payload.limit,
        offset: payload.offset,
        failed_webhook_deliveries: payload.failed_webhook_deliveries,
      });
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to load queue state.",
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }

  async function refreshCurrentPage() {
    await fetchQueues({
      status: statusFilter,
      jobType: jobTypeFilter,
      offset: data.offset,
    });
  }

  async function handleRunReaper() {
    setActionBusy("reaper");
    setErrorBanner(null);
    try {
      const res = await fetch("/api/operator/queues/reaper", {
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        purged_count?: number;
        failed_count?: number;
        otps_purged?: number;
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Reaper sweep failed.");
      }

      toast.success(
        "Reaper sweep completed",
        `Purged ${payload.purged_count ?? 0} transfer(s), ${payload.otps_purged ?? 0} expired OTP(s)${payload.failed_count ? `, ${payload.failed_count} failed` : ""}.`,
      );
      await refreshCurrentPage();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Reaper sweep failed.",
      );
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRunWebhooks() {
    setActionBusy("webhooks");
    setErrorBanner(null);
    try {
      const res = await fetch("/api/operator/queues/webhooks", {
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        claimed?: number;
        delivered?: number;
        failed?: number;
        dead_letter?: number;
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Webhook dispatch failed.");
      }

      toast.success(
        "Webhook dispatch batch completed",
        `Claimed ${payload.claimed ?? 0}: ${payload.delivered ?? 0} delivered, ${payload.failed ?? 0} retrying, ${payload.dead_letter ?? 0} dead-letter.`,
      );
      await refreshCurrentPage();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Webhook dispatch failed.",
      );
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRetryAllDeadLetter() {
    setActionBusy("retry-all");
    setErrorBanner(null);
    try {
      const body =
        jobTypeFilter !== "all" ? { job_type: jobTypeFilter } : {};
      const res = await fetch(
        "/api/operator/queues/jobs/retry-dead-letter",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        retried_count?: number;
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Bulk job retry failed.");
      }

      toast.success(
        "Dead-letter jobs requeued",
        `Reset ${payload.retried_count ?? 0} job(s) to pending.`,
      );
      setRetryAllModalOpen(false);
      await refreshCurrentPage();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Bulk job retry failed.",
      );
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRetryJob(jobId: string) {
    setActionBusy(`retry:${jobId}`);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/operator/queues/jobs/${encodeURIComponent(jobId)}/retry`,
        { method: "POST" },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to retry job.");
      }
      toast.success("Job requeued", jobId);
      await refreshCurrentPage();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Unable to retry job.",
      );
    } finally {
      setActionBusy(null);
    }
  }

  async function handleDismissJob(jobId: string) {
    setActionBusy(`dismiss:${jobId}`);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/operator/queues/jobs/${encodeURIComponent(jobId)}`,
        { method: "DELETE" },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to dismiss job.");
      }
      toast.success("Job dismissed", jobId);
      await fetchQueues({
        status: statusFilter,
        jobType: jobTypeFilter,
        offset:
          data.jobs.length <= 1 && data.offset > 0
            ? Math.max(0, data.offset - data.limit)
            : data.offset,
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Unable to dismiss job.",
      );
    } finally {
      setActionBusy(null);
    }
  }

  const pageStart = data.total === 0 ? 0 : data.offset + 1;
  const pageEnd = Math.min(data.offset + data.jobs.length, data.total);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <SectionHeader
          as="h1"
          eyebrow="Gateward Sentinel"
          title="Worker & Queue Controls"
          description="Inspect background job queues, monitor worker completion heartbeat, trigger manual reaper or webhook sweeps, and retry or dismiss failed jobs."
        />
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant={data.summary.last_completed_at ? "success" : "warning"}
          >
            Last job completed:{" "}
            {formatRelativeDuration(
              data.summary.last_completed_at,
              data.server_time,
            )}
          </Badge>
          {data.summary.last_completed_at && (
            <span className="text-xs text-muted">
              ({formatShortTimestamp(data.summary.last_completed_at)})
            </span>
          )}
        </div>
      </div>

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          loading={actionBusy === "reaper"}
          disabled={actionBusy !== null}
          onClick={() => void handleRunReaper()}
        >
          Run Reaper Sweep Now
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={actionBusy === "webhooks"}
          disabled={actionBusy !== null}
          onClick={() => void handleRunWebhooks()}
        >
          Run Webhook Dispatch
        </Button>
        <Button
          type="button"
          variant="danger"
          size="sm"
          disabled={
            actionBusy !== null || data.summary.dead_letter === 0
          }
          onClick={() => setRetryAllModalOpen(true)}
        >
          Retry All Dead-Letter ({data.summary.dead_letter})
        </Button>
      </div>

      {/* Status Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardContent>
            <p className="text-xs font-medium text-muted">Pending</p>
            <p className="mt-1 text-2xl font-semibold text-fg">
              {data.summary.pending}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="text-xs font-medium text-muted">Running</p>
            <p className="mt-1 text-2xl font-semibold text-fg">
              {data.summary.running}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="text-xs font-medium text-muted">Failed (retrying)</p>
            <p className="mt-1 text-2xl font-semibold text-fg">
              {data.summary.failed}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="text-xs font-medium text-muted">Dead-letter</p>
            <p className="mt-1 text-2xl font-semibold text-danger-fg">
              {data.summary.dead_letter}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="text-xs font-medium text-muted">Completed (24h)</p>
            <p className="mt-1 text-2xl font-semibold text-fg">
              {data.summary.completed_24h}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Background Jobs Table */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <CardTitle>Background jobs</CardTitle>
            <CardDescription>
              Email payloads are redacted automatically via{" "}
              <span className="font-mono">sanitizeDeadLetterPayload</span>.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Select
              id="queue-status-filter"
              label="Status"
              value={statusFilter}
              onChange={(e) => {
                const nextStatus = e.target.value as OperatorJobStatusFilter;
                setStatusFilter(nextStatus);
                void fetchQueues({
                  status: nextStatus,
                  jobType: jobTypeFilter,
                  offset: 0,
                });
              }}
            >
              <option value="all">All statuses</option>
              <option value="dead_letter">Dead-letter</option>
              <option value="failed">Failed</option>
              <option value="pending">Pending</option>
              <option value="running">Running</option>
              <option value="completed">Completed</option>
            </Select>

            <Select
              id="queue-type-filter"
              label="Job type"
              value={jobTypeFilter}
              onChange={(e) => {
                const nextType = e.target.value;
                setJobTypeFilter(nextType);
                void fetchQueues({
                  status: statusFilter,
                  jobType: nextType,
                  offset: 0,
                });
              }}
            >
              <option value="all">All job types</option>
              {JOB_TYPE_OPTIONS.map((jt) => (
                <option key={jt} value={jt}>
                  {jt}
                </option>
              ))}
            </Select>

            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={loading}
              onClick={() => void refreshCurrentPage()}
            >
              Refresh
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {errorBanner && (
            <AlertBanner variant="danger" title="Queue operation error">
              <p>{errorBanner}</p>
            </AlertBanner>
          )}

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full divide-y divide-border text-left text-xs">
              <thead className="bg-elevated/60 text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Job</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Attempts</th>
                  <th className="px-4 py-3 font-medium">Schedule & lock</th>
                  <th className="px-4 py-3 font-medium">Diagnostics</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {data.jobs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-sm text-muted"
                    >
                      No background jobs match the selected filters.
                    </td>
                  </tr>
                ) : (
                  data.jobs.map((job) => {
                    const retryable =
                      job.status === "failed" || job.status === "dead_letter";
                    const retryBusy = actionBusy === `retry:${job.id}`;
                    const dismissBusy = actionBusy === `dismiss:${job.id}`;
                    return (
                      <tr key={job.id} className="align-top">
                        <td className="px-4 py-3">
                          <p className="font-mono font-medium text-fg">
                            {job.job_type}
                          </p>
                          <p className="mt-0.5 font-mono text-muted">
                            {job.id}
                          </p>
                        </td>

                        <td className="px-4 py-3">
                          <Badge variant={badgeVariantForJobStatus(job.status)}>
                            {job.status}
                          </Badge>
                        </td>

                        <td className="px-4 py-3 font-mono text-fg-secondary">
                          {job.attempts} / {job.max_attempts}
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap text-muted">
                          <p>Run: {formatShortTimestamp(job.run_at)}</p>
                          {job.completed_at && (
                            <p className="mt-0.5">
                              Done: {formatShortTimestamp(job.completed_at)}
                            </p>
                          )}
                          {job.locked_by && (
                            <p className="mt-0.5 font-mono text-fg-secondary">
                              Worker: {job.locked_by}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          {job.last_error && (
                            <p className="mb-1.5 max-w-md text-danger-fg">
                              {job.last_error}
                            </p>
                          )}
                          <details className="max-w-md">
                            <summary className="cursor-pointer font-medium text-accent hover:underline">
                              Sanitized payload
                            </summary>
                            <pre className="mt-2 overflow-x-auto rounded-lg border border-border bg-elevated/60 p-2 font-mono text-xs text-fg-secondary">
                              {JSON.stringify(job.payload, null, 2)}
                            </pre>
                          </details>
                        </td>

                        <td className="px-4 py-3 text-right">
                          {retryable ? (
                            <div className="flex flex-wrap justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={actionBusy !== null || loading}
                                loading={retryBusy}
                                onClick={() => void handleRetryJob(job.id)}
                              >
                                Retry
                              </Button>
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                disabled={actionBusy !== null || loading}
                                loading={dismissBusy}
                                onClick={() => void handleDismissJob(job.id)}
                              >
                                Dismiss
                              </Button>
                            </div>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-muted">
            <span>
              Showing {pageStart}–{pageEnd} of {data.total} jobs
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || data.offset <= 0}
                onClick={() =>
                  void fetchQueues({
                    status: statusFilter,
                    jobType: jobTypeFilter,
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
                  void fetchQueues({
                    status: statusFilter,
                    jobType: jobTypeFilter,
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

      {/* Collapsible Failed Webhook Deliveries */}
      <Card>
        <CardContent>
          <details>
            <summary className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium text-fg">
              <span>
                Failed Webhook Deliveries (
                {data.failed_webhook_deliveries.length})
              </span>
              <Badge
                variant={
                  data.failed_webhook_deliveries.length > 0
                    ? "warning"
                    : "neutral"
                }
              >
                {data.failed_webhook_deliveries.length} recent
              </Badge>
            </summary>

            {data.failed_webhook_deliveries.length === 0 ? (
              <p className="mt-4 text-xs text-muted">
                No failed or dead-letter webhook deliveries recorded.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto rounded-xl border border-border">
                <table className="min-w-full divide-y divide-border text-left text-xs">
                  <thead className="bg-elevated/60 text-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Delivery / Hook</th>
                      <th className="px-4 py-2.5 font-medium">Event</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium">Attempts</th>
                      <th className="px-4 py-2.5 font-medium">Last error</th>
                      <th className="px-4 py-2.5 font-medium">Next / Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-surface">
                    {data.failed_webhook_deliveries.map((wd) => (
                      <tr key={wd.id} className="align-top">
                        <td className="px-4 py-2.5 font-mono text-muted">
                          <p className="text-fg">{wd.id}</p>
                          <p>Hook: {wd.webhook_id}</p>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-fg">
                          {wd.event_type}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant={badgeVariantForJobStatus(wd.status)}>
                            {wd.status}
                            {wd.last_status_code
                              ? ` (${wd.last_status_code})`
                              : ""}
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-fg-secondary">
                          {wd.attempt_count}
                        </td>
                        <td className="px-4 py-2.5 max-w-xs text-danger-fg">
                          {wd.last_error ?? "—"}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap text-muted">
                          <p>Next: {formatShortTimestamp(wd.next_attempt_at)}</p>
                          <p>Add: {formatShortTimestamp(wd.created_at)}</p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>
        </CardContent>
      </Card>

      {/* Retry All Dead-Letter Modal */}
      <Modal
        isOpen={retryAllModalOpen}
        onClose={() => {
          if (actionBusy === null) setRetryAllModalOpen(false);
        }}
        title="Retry all dead-letter jobs?"
        description={
          jobTypeFilter !== "all"
            ? `Reset up to 100 dead-letter "${jobTypeFilter}" jobs back to pending with attempts = 0.`
            : "Reset up to 100 dead-letter jobs back to pending with attempts = 0."
        }
        preventClose={actionBusy !== null}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={actionBusy !== null}
              onClick={() => setRetryAllModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={actionBusy === "retry-all"}
              onClick={() => void handleRetryAllDeadLetter()}
            >
              Retry Dead-Letter Jobs
            </Button>
          </div>
        }
      >
        <p className="text-sm text-fg-secondary">
          Requeued jobs will run immediately on the next worker poll cycle.
        </p>
      </Modal>
    </div>
  );
}
