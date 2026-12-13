"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { redirectIfOperatorUnlockRequired } from "@/components/operator/operator-fetch";
import { OperatorStepUpModal } from "@/components/operator/OperatorStepUpModal";
import {
  AlertBanner,
  AlertTriangleIcon,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Modal,
  SectionHeader,
  Select,
  ShieldIcon,
  useToast,
} from "@/components/ui";
import type { AbuseReportStatus, AbuseTargetKind } from "@/lib/abuse/validation";
import { formatShortTimestamp } from "@/lib/operator/format";
import type {
  AbuseReportSummary,
  OperatorOverviewData,
  ResourceMetadataLookup,
} from "@/lib/operator/service";

interface OperatorConsoleProps {
  initialOverview: OperatorOverviewData;
  initialReports: readonly AbuseReportSummary[];
}

type ReportFilterValue = AbuseReportStatus | "all";

function formatReportStatusVariant(
  status: AbuseReportStatus,
): "warning" | "success" | "neutral" {
  if (status === "open") return "warning";
  if (status === "actioned") return "success";
  return "neutral";
}

function formatReportStatusLabel(status: AbuseReportStatus): string {
  if (status === "open") return "Open";
  if (status === "actioned") return "Actioned";
  return "Dismissed";
}

function formatCategoryLabel(category: string): string {
  switch (category) {
    case "phishing":
      return "Phishing";
    case "malware":
      return "Malware";
    case "harassment":
      return "Harassment";
    case "illegal_content":
      return "Illegal content";
    case "spam":
      return "Spam";
    default:
      return "Other";
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function OperatorConsole({
  initialOverview,
  initialReports,
}: OperatorConsoleProps) {
  const toast = useToast();
  const [overview, setOverview] =
    useState<OperatorOverviewData>(initialOverview);
  const [reports, setReports] =
    useState<readonly AbuseReportSummary[]>(initialReports);
  const [statusFilter, setStatusFilter] = useState<ReportFilterValue>("open");
  const [loadingReports, setLoadingReports] = useState(false);
  const [triagingReportId, setTriagingReportId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Metadata-only resource lookup
  const [lookupKind, setLookupKind] = useState<AbuseTargetKind>("transfer");
  const [lookupId, setLookupId] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] =
    useState<ResourceMetadataLookup | null>(null);

  // Confirmed burn / takedown modal state
  const [takedownTarget, setTakedownTarget] = useState<{
    kind: AbuseTargetKind;
    id: string;
    reportId?: string;
  } | null>(null);
  const [takedownReason, setTakedownReason] = useState(
    "Confirmed abuse report takedown",
  );
  const [takedownBusy, setTakedownBusy] = useState(false);
  const [takedownError, setTakedownError] = useState<string | null>(null);

  // Ban Reporter IP modal state
  const [banReportTarget, setBanReportTarget] = useState<AbuseReportSummary | null>(
    null,
  );
  const [banReason, setBanReason] = useState(
    "Abusive reporter IP banned from operator safety queue",
  );
  const [banExpiresHours, setBanExpiresHours] = useState("");
  const [banBusy, setBanBusy] = useState(false);
  const [banError, setBanError] = useState<string | null>(null);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingStepUpAction, setPendingStepUpAction] = useState<
    "takedown" | "ban-reporter" | null
  >(null);
  const router = useRouter();
  const reportsSeqRef = useRef(0);
  const lookupSeqRef = useRef(0);

  async function refreshOverviewAndReports(nextFilter: ReportFilterValue) {
    const seq = ++reportsSeqRef.current;
    setLoadingReports(true);
    setActionError(null);
    try {
      const [ovRes, repRes] = await Promise.all([
        fetch("/api/operator/overview", { cache: "no-store" }),
        fetch(
          `/api/operator/reports?status=${encodeURIComponent(nextFilter)}&limit=50`,
          { cache: "no-store" },
        ),
      ]);
      const ovData = (await ovRes.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        overview?: OperatorOverviewData;
        error?: string;
      } | null;
      const repData = (await repRes.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        reports?: AbuseReportSummary[];
        error?: string;
      } | null;
      if (seq !== reportsSeqRef.current) return;
      if (
        redirectIfOperatorUnlockRequired(ovRes, ovData, router, "/operator/safety") ||
        redirectIfOperatorUnlockRequired(repRes, repData, router, "/operator/safety")
      ) {
        return;
      }

      if (!ovRes.ok || !ovData?.ok || !ovData.overview) {
        throw new Error(ovData?.error ?? "Unable to refresh operator overview.");
      }
      if (!repRes.ok || !repData?.ok || !repData.reports) {
        throw new Error(repData?.error ?? "Unable to load abuse reports.");
      }
      setOverview(ovData.overview);
      setReports(repData.reports);
    } catch (err) {
      if (seq !== reportsSeqRef.current) return;
      setActionError(
        err instanceof Error ? err.message : "Failed to refresh operator data.",
      );
    } finally {
      if (seq === reportsSeqRef.current) {
        setLoadingReports(false);
      }
    }
  }

  async function handleFilterChange(nextFilter: ReportFilterValue) {
    setStatusFilter(nextFilter);
    await refreshOverviewAndReports(nextFilter);
  }

  async function handleTriageReport(
    reportId: string,
    status: "dismissed" | "actioned",
    resolutionNote: string,
  ) {
    setTriagingReportId(reportId);
    setActionError(null);
    try {
      const res = await fetch(
        `/api/operator/reports/${encodeURIComponent(reportId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status, resolution_note: resolutionNote }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error ?? "Unable to update report status.");
      }
      toast.success(
        status === "dismissed" ? "Report dismissed" : "Report marked actioned",
        "Operator governance audit trail updated.",
      );
      await refreshOverviewAndReports(statusFilter);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Unable to update abuse report.",
      );
    } finally {
      setTriagingReportId(null);
    }
  }

  async function runMetadataLookup(
    kind: AbuseTargetKind,
    id: string,
  ): Promise<void> {
    const seq = ++lookupSeqRef.current;
    setLookupKind(kind);
    setLookupId(id);
    setLookupError(null);
    setLookupBusy(true);
    try {
      const res = await fetch(
        `/api/operator/lookup?target_kind=${encodeURIComponent(kind)}&target_id=${encodeURIComponent(id.trim())}`,
        { cache: "no-store" },
      );
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        metadata?: ResourceMetadataLookup;
        error?: string;
      } | null;
      if (seq !== lookupSeqRef.current) return;
      if (
        redirectIfOperatorUnlockRequired(res, data, router, "/operator/safety")
      ) {
        return;
      }
      if (!res.ok || !data?.ok || !data.metadata) {
        throw new Error(data?.error ?? "Unable to look up resource metadata.");
      }
      setLookupResult(data.metadata);
    } catch (err) {
      if (seq !== lookupSeqRef.current) return;
      setLookupResult(null);
      setLookupError(
        err instanceof Error ? err.message : "Metadata lookup failed.",
      );
    } finally {
      if (seq === lookupSeqRef.current) {
        setLookupBusy(false);
      }
    }
  }

  async function ensureStepUpReady(): Promise<boolean> {
    const statusRes = await fetch("/api/operator/step-up/status", {
      cache: "no-store",
    });
    const statusData = (await statusRes.json().catch(() => null)) as {
      ok?: boolean;
      verified?: boolean;
      code?: string;
    } | null;
    if (
      redirectIfOperatorUnlockRequired(
        statusRes,
        statusData,
        router,
        "/operator/safety",
      )
    ) {
      return false;
    }
    if (!statusRes.ok || !statusData?.ok) {
      throw new Error("Unable to verify operator step-up status.");
    }
    return Boolean(statusData.verified);
  }

  async function executeConfirmedTakedown(options?: {
    skipStepUpCheck?: boolean;
  }) {
    if (!takedownTarget) return;
    setTakedownError(null);
    setTakedownBusy(true);
    try {
      if (!options?.skipStepUpCheck) {
        const verified = await ensureStepUpReady();
        if (!verified) {
          setPendingStepUpAction("takedown");
          setStepUpOpen(true);
          return;
        }
      }

      const res = await fetch("/api/operator/takedown", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_kind: takedownTarget.kind,
          target_id: takedownTarget.id,
          reason: takedownReason.trim() || "Confirmed safety takedown",
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        resource_found?: boolean;
        new_status?: string | null;
        reports_actioned?: number;
        error?: string;
      } | null;
      if (
        redirectIfOperatorUnlockRequired(res, data, router, "/operator/safety")
      ) {
        return;
      }
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpAction("takedown");
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error ?? "Unable to complete takedown.");
      }

      toast.success(
        "Resource burned & reports actioned",
        data.resource_found
          ? `${takedownTarget.kind} marked ${data.new_status ?? "removed"} (${data.reports_actioned ?? 0} report(s) closed).`
          : `No active resource found; ${data.reports_actioned ?? 0} open report(s) closed.`,
      );
      const completedTarget = takedownTarget;
      setTakedownTarget(null);
      await refreshOverviewAndReports(statusFilter);
      if (
        lookupResult &&
        lookupResult.target_id === completedTarget.id &&
        lookupResult.target_kind === completedTarget.kind
      ) {
        await runMetadataLookup(completedTarget.kind, completedTarget.id);
      }
    } catch (err) {
      setTakedownError(
        err instanceof Error ? err.message : "Takedown failed.",
      );
    } finally {
      setTakedownBusy(false);
    }
  }

  async function handleConfirmTakedown(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await executeConfirmedTakedown();
  }

  async function executeBanReporterIp(options?: {
    skipStepUpCheck?: boolean;
  }) {
    if (!banReportTarget) return;
    setBanBusy(true);
    setBanError(null);
    try {
      if (!options?.skipStepUpCheck) {
        const verified = await ensureStepUpReady();
        if (!verified) {
          setPendingStepUpAction("ban-reporter");
          setStepUpOpen(true);
          return;
        }
      }

      const parsedExpiry =
        banExpiresHours.trim().length > 0 ? Number(banExpiresHours) : null;
      const res = await fetch("/api/operator/blocklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "abuse_report_ip",
          report_id: banReportTarget.id,
          reason: banReason.trim(),
          expires_hours: parsedExpiry,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        entry?: { value_display: string };
        error?: string;
      } | null;
      if (
        redirectIfOperatorUnlockRequired(res, data, router, "/operator/safety")
      ) {
        return;
      }
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpAction("ban-reporter");
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error ?? "Unable to ban reporter IP hash.");
      }

      toast.success(
        "Reporter IP hash banned",
        `Added ${data.entry?.value_display ?? banReportTarget.reporter_ip_hash_prefix} to active blocklist.`,
      );
      setBanReportTarget(null);
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("gateward:operator-blocklist-updated"),
        );
      }
    } catch (err) {
      setBanError(
        err instanceof Error ? err.message : "Unable to ban reporter IP.",
      );
    } finally {
      setBanBusy(false);
    }
  }

  async function handleConfirmBanReporterIp(e: React.FormEvent) {
    e.preventDefault();
    await executeBanReporterIp();
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Gateward Sentinel"
        title="Metadata-Only Operator Console"
        description="Triage public safety reports, inspect non-sensitive resource status by ID, and execute emergency burns without ever accessing plaintext payloads, filenames, or decryption keys."
      />

      <AlertBanner variant="info" title="Zero-Knowledge Operator Boundary">
        <p>
          Operators can see only UUIDs, lifecycle states, chunk/byte counts,
          salted IP hash prefixes, and user-submitted report categories.
          Plaintext files, filenames, reminder emails, and{" "}
          <span className="font-mono">#fragment</span> keys remain inaccessible.
          Every triage and takedown action is recorded in the immutable SHA-256
          governance audit chain.
        </p>
      </AlertBanner>

      {/* Operational KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent>
            <p className="text-xs font-medium text-muted">Open abuse reports</p>
            <p className="mt-1 text-2xl font-semibold text-fg">
              {overview.counts.open_reports}
            </p>
            <p className="mt-1 text-xs text-muted">
              {overview.counts.actioned_reports} actioned ·{" "}
              {overview.counts.dismissed_reports} dismissed
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            <p className="text-xs font-medium text-muted">Dead-letter jobs</p>
            <p className="mt-1 text-2xl font-semibold text-fg">
              {overview.counts.dead_letter_jobs}
            </p>
            <p className="mt-1 text-xs text-muted">
              {overview.counts.failed_jobs} retrying ·{" "}
              {overview.counts.pending_jobs} pending
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            <p className="text-xs font-medium text-muted">
              Unpurged expired transfers
            </p>
            <p className="mt-1 text-2xl font-semibold text-fg">
              {overview.counts.unpurged_expired_transfers}
            </p>
            <p className="mt-1 text-xs text-muted">
              Awaiting background reaper sweep
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            <p className="text-xs font-medium text-muted">
              Unpurged expired rooms
            </p>
            <p className="mt-1 text-2xl font-semibold text-fg">
              {overview.counts.unpurged_expired_rooms}
            </p>
            <p className="mt-1 text-xs text-muted">
              Awaiting background reaper sweep
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Abuse Reports Triage Queue */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-accent">Safety Queue</p>
              <CardTitle>Public abuse reports</CardTitle>
              <CardDescription>
                Submitted via guest portal footers with Proof-of-Work and
                automatic <span className="font-mono">#fragment</span> key
                redaction.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(["open", "actioned", "dismissed", "all"] as const).map(
                (tab) => (
                  <Button
                    key={tab}
                    type="button"
                    size="sm"
                    variant={statusFilter === tab ? "primary" : "secondary"}
                    disabled={loadingReports}
                    onClick={() => void handleFilterChange(tab)}
                  >
                    {tab === "all"
                      ? "All"
                      : formatReportStatusLabel(tab)}
                  </Button>
                ),
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {actionError && (
            <AlertBanner
              variant="danger"
              onDismiss={() => setActionError(null)}
            >
              {actionError}
            </AlertBanner>
          )}

          {reports.length === 0 ? (
            <EmptyState
              icon={<ShieldIcon className="h-5 w-5" />}
              title="No reports in this view"
              description="There are no safety reports matching the selected status filter."
            />
          ) : (
            <div className="space-y-3">
              {reports.map((report) => (
                <div
                  key={report.id}
                  className="rounded-xl border border-warm-border bg-warm-canvas p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={formatReportStatusVariant(report.status)}
                          size="sm"
                        >
                          {formatReportStatusLabel(report.status)}
                        </Badge>
                        <Badge variant="neutral" size="sm">
                          {report.target_kind}
                        </Badge>
                        <Badge variant="accent" size="sm">
                          {formatCategoryLabel(report.category)}
                        </Badge>
                      </div>
                      <p className="font-mono text-xs text-fg break-all">
                        Target: {report.target_id}
                      </p>
                      <p className="text-xs text-muted">
                        Report ID:{" "}
                        <span className="font-mono">{report.id}</span> ·
                        Reporter hash:{" "}
                        <span className="font-mono">
                          {report.reporter_ip_hash_prefix}
                        </span>{" "}
                        · {formatShortTimestamp(report.created_at)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          void runMetadataLookup(
                            report.target_kind,
                            report.target_id,
                          )
                        }
                      >
                        Inspect ID
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setBanError(null);
                          setBanReason(
                            "Abusive reporter IP banned from operator safety queue",
                          );
                          setBanExpiresHours("");
                          setBanReportTarget(report);
                        }}
                      >
                        Ban Reporter IP
                      </Button>
                      {report.status === "open" && (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={triagingReportId !== null}
                            loading={triagingReportId === report.id}
                            onClick={() =>
                              void handleTriageReport(
                                report.id,
                                "dismissed",
                                "Reviewed — no safety action required",
                              )
                            }
                          >
                            Dismiss
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            disabled={triagingReportId !== null}
                            onClick={() => {
                              setTakedownError(null);
                              setTakedownReason(
                                "Confirmed abuse report takedown",
                              );
                              setTakedownTarget({
                                kind: report.target_kind,
                                id: report.target_id,
                                reportId: report.id,
                              });
                            }}
                          >
                            Burn &amp; Action
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  <p className="mt-3 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg">
                    {report.reason}
                  </p>

                  {report.resolution_note && (
                    <p className="mt-2 text-xs text-muted">
                      Resolution: {report.resolution_note}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Metadata-Only Resource Lookup & Emergency Takedown */}
      <Card>
        <CardHeader>
          <p className="text-xs font-semibold text-accent">
            Emergency Controls
          </p>
          <CardTitle>Metadata-only lookup &amp; burn by ID</CardTitle>
          <CardDescription>
            Inspect operational status for any transfer, dropbox, or exchange
            room UUID and trigger immediate zero-knowledge removal when needed.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runMetadataLookup(lookupKind, lookupId);
            }}
            className="grid gap-3 sm:grid-cols-[180px_1fr_auto] sm:items-end"
          >
            <Select
              id="operator-lookup-kind"
              label="Resource type"
              value={lookupKind}
              onChange={(e) => setLookupKind(e.target.value as AbuseTargetKind)}
            >
              <option value="transfer">Transfer</option>
              <option value="dropbox">Dropbox</option>
              <option value="room">Exchange Room</option>
            </Select>

            <Input
              id="operator-lookup-id"
              label="Resource UUID"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              placeholder="00000000-0000-0000-0000-000000000000"
              required
            />

            <Button
              type="submit"
              variant="secondary"
              size="md"
              loading={lookupBusy}
              loadingLabel="Checking..."
            >
              Inspect metadata
            </Button>
          </form>

          {lookupError && (
            <AlertBanner variant="danger">{lookupError}</AlertBanner>
          )}

          {lookupResult && (
            <div className="rounded-xl border border-warm-border bg-warm-canvas p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Badge variant="neutral" size="sm">
                      {lookupResult.target_kind}
                    </Badge>
                    <Badge
                      variant={
                        lookupResult.found
                          ? lookupResult.status === "active"
                            ? "success"
                            : "warning"
                          : "neutral"
                      }
                      size="sm"
                    >
                      {lookupResult.found ? lookupResult.status : "Not found"}
                    </Badge>
                    <span className="text-xs text-muted">
                      Open reports: {lookupResult.open_report_count}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-fg break-all">
                    {lookupResult.target_id}
                  </p>
                </div>

                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    setTakedownError(null);
                    setTakedownReason("Operator metadata takedown");
                    setTakedownTarget({
                      kind: lookupResult.target_kind,
                      id: lookupResult.target_id,
                    });
                  }}
                >
                  <AlertTriangleIcon className="h-3.5 w-3.5" />
                  <span>Emergency burn / close</span>
                </Button>
              </div>

              {lookupResult.found && lookupResult.target_kind === "transfer" && (
                <dl className="grid gap-3 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-muted">Direction &amp; mode</dt>
                    <dd className="mt-0.5 font-medium text-fg">
                      {lookupResult.direction} · {lookupResult.delivery_mode}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Size &amp; chunks</dt>
                    <dd className="mt-0.5 font-medium text-fg">
                      {formatBytes(lookupResult.total_size_bytes)} (
                      {lookupResult.chunk_count} chunks)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Purged</dt>
                    <dd className="mt-0.5 font-medium text-fg">
                      {lookupResult.storage_purged_at ? "Yes" : "No"} ·
                      Downloads: {lookupResult.download_count}
                    </dd>
                  </div>
                </dl>
              )}

              {lookupResult.found && lookupResult.target_kind === "dropbox" && (
                <dl className="grid gap-3 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-muted">Scope</dt>
                    <dd className="mt-0.5 font-medium text-fg">
                      {lookupResult.is_organization_dropbox
                        ? "Organization"
                        : "Personal"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Submissions</dt>
                    <dd className="mt-0.5 font-medium text-fg">
                      {lookupResult.submission_count} /{" "}
                      {lookupResult.max_submissions}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Portal listing</dt>
                    <dd className="mt-0.5 font-medium text-fg">
                      {lookupResult.listed_on_portal ? "Listed" : "Unlisted"}
                    </dd>
                  </div>
                </dl>
              )}

              {lookupResult.found && lookupResult.target_kind === "room" && (
                <dl className="grid gap-3 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-muted">Active items</dt>
                    <dd className="mt-0.5 font-medium text-fg">
                      {lookupResult.active_item_count} /{" "}
                      {lookupResult.max_items}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Used storage</dt>
                    <dd className="mt-0.5 font-medium text-fg">
                      {formatBytes(lookupResult.used_bytes)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Storage purged</dt>
                    <dd className="mt-0.5 font-medium text-fg">
                      {lookupResult.storage_purged_at ? "Yes" : "No"}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent Operator Governance Audit Events */}
      <Card>
        <CardHeader>
          <p className="text-xs font-semibold text-accent">Audit Trail</p>
          <CardTitle>Recent operator actions</CardTitle>
          <CardDescription>
            SHA-256 hash-chained governance events recorded for operator triage
            and emergency takedowns.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {overview.recent_audit.length === 0 ? (
            <p className="text-sm text-muted">
              No operator governance actions recorded yet.
            </p>
          ) : (
            <div className="space-y-2">
              {overview.recent_audit.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warm-border bg-warm-canvas px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="neutral" size="sm">
                      {entry.event_type}
                    </Badge>
                    {entry.target_id && (
                      <span className="font-mono text-fg break-all">
                        {entry.target_id}
                      </span>
                    )}
                  </div>
                  <span className="text-muted">
                    {formatShortTimestamp(entry.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Modal
        isOpen={takedownTarget !== null}
        onClose={() => {
          if (!takedownBusy) {
            setTakedownTarget(null);
          }
        }}
        eyebrow="Irreversible Safety Action"
        title="Confirm emergency burn & takedown"
        description="Immediately disables link access, deletes encrypted chunks from storage, clears key shares/reminder emails, and marks linked open abuse reports as actioned."
        preventClose={takedownBusy}
      >
        {takedownTarget && (
          <form
            onSubmit={(e) => void handleConfirmTakedown(e)}
            className="space-y-4"
          >
            <div className="rounded-lg border border-warm-border bg-warm-canvas px-3 py-2.5 text-xs">
              <p className="font-medium text-muted">
                Target ({takedownTarget.kind})
              </p>
              <p className="mt-1 font-mono text-fg break-all">
                {takedownTarget.id}
              </p>
            </div>

            <Input
              id="operator-takedown-reason"
              label="Audit resolution note"
              value={takedownReason}
              onChange={(e) => setTakedownReason(e.target.value)}
              maxLength={300}
              required
            />

            {takedownError && (
              <AlertBanner variant="danger">{takedownError}</AlertBanner>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={takedownBusy}
                onClick={() => setTakedownTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                loading={takedownBusy}
                loadingLabel="Burning resource..."
              >
                Confirm burn &amp; action
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={banReportTarget !== null}
        onClose={() => {
          if (!banBusy) setBanReportTarget(null);
        }}
        title="Ban reporter IP hash"
        description="Blocks the full server-side HMAC-SHA-256 IP hash recorded on this abuse report across public signups, guest uploads, and abuse reports."
        preventClose={banBusy}
      >
        {banReportTarget && (
          <form
            onSubmit={(e) => void handleConfirmBanReporterIp(e)}
            className="space-y-4"
          >
            <div className="rounded-lg border border-warm-border bg-warm-canvas px-3 py-2.5 text-xs">
              <p className="font-medium text-muted">Reporter IP hash prefix</p>
              <p className="mt-1 font-mono text-fg">
                {banReportTarget.reporter_ip_hash_prefix}
              </p>
            </div>

            <Input
              id="operator-ban-reason"
              label="Blocklist reason"
              value={banReason}
              onChange={(e) => setBanReason(e.target.value)}
              minLength={3}
              maxLength={300}
              required
            />

            <Input
              id="operator-ban-expires"
              type="number"
              min={1}
              max={8760}
              label="TTL hours (optional)"
              hint="Leave blank for a permanent blocklist rule."
              value={banExpiresHours}
              onChange={(e) => setBanExpiresHours(e.target.value)}
              placeholder="Permanent"
            />

            {banError && <AlertBanner variant="danger">{banError}</AlertBanner>}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={banBusy}
                onClick={() => setBanReportTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                loading={banBusy}
              >
                Confirm IP Ban
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => {
          setStepUpOpen(false);
          setPendingStepUpAction(null);
        }}
        actionDescription={
          pendingStepUpAction === "ban-reporter"
            ? "Confirm your operator identity before adding this reporter IP hash to the active platform blocklist."
            : "Confirm your operator identity before permanently burning this resource and purging its encrypted storage."
        }
        onVerified={async () => {
          const action = pendingStepUpAction;
          setStepUpOpen(false);
          setPendingStepUpAction(null);
          if (action === "ban-reporter") {
            await executeBanReporterIp({ skipStepUpCheck: true });
          } else if (action === "takedown") {
            await executeConfirmedTakedown({ skipStepUpCheck: true });
          }
        }}
      />
    </div>
  );
}
