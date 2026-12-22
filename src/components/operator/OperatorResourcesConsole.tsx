"use client";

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
  Checkbox,
  Input,
  Modal,
  SectionHeader,
  Select,
  Textarea,
  useToast,
} from "@/components/ui";
import { formatBytes, formatShortTimestamp } from "@/lib/operator/format";
import type {
  OperatorResourcesListResult,
  OperatorResourceSummary,
} from "@/lib/operator/phase2-service";
import type {
  OperatorResourceKind,
  OperatorResourceStatusFilter,
} from "@/lib/operator/validation";

interface OperatorResourcesConsoleProps {
  initialData: OperatorResourcesListResult;
}

const KIND_TABS: readonly { id: OperatorResourceKind; label: string }[] = [
  { id: "transfer", label: "Transfers" },
  { id: "dropbox", label: "File Requests" },
  { id: "room", label: "Client Rooms" },
];

function badgeVariantForStatus(
  status: string,
): "neutral" | "accent" | "success" | "warning" | "danger" | "info" {
  if (status === "active") return "success";
  if (status === "pending") return "info";
  if (status === "expired") return "warning";
  if (status === "burned" || status === "closed") return "danger";
  return "neutral";
}

function formatItemLabel(kind: OperatorResourceKind, count: number): string {
  if (kind === "transfer") {
    return `${count} ${count === 1 ? "chunk" : "chunks"}`;
  }
  if (kind === "dropbox") {
    return `${count} ${count === 1 ? "submission" : "submissions"}`;
  }
  return `${count} ${count === 1 ? "item" : "items"}`;
}

export function OperatorResourcesConsole({
  initialData,
}: OperatorResourcesConsoleProps) {
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<OperatorResourcesListResult>(initialData);
  const [kind, setKind] = useState<OperatorResourceKind>(initialData.kind);
  const [statusFilter, setStatusFilter] =
    useState<OperatorResourceStatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [unpurgedOnly, setUnpurgedOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);
  const kindTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Bulk Burn modal
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpMode, setStepUpMode] = useState<"bulk" | "single">("bulk");

  // Single Burn modal
  const [burnTarget, setBurnTarget] = useState<OperatorResourceSummary | null>(
    null,
  );
  const [burnReason, setBurnReason] = useState("");
  const [burnBusy, setBurnBusy] = useState(false);
  const [burnError, setBurnError] = useState<string | null>(null);

  // Expiry modal
  const [expiryTarget, setExpiryTarget] =
    useState<OperatorResourceSummary | null>(null);
  const [expiryAction, setExpiryAction] = useState<"expire_now" | "extend">(
    "expire_now",
  );
  const [extendHours, setExtendHours] = useState("24");
  const [expiryReason, setExpiryReason] = useState("");
  const [expiryBusy, setExpiryBusy] = useState(false);
  const [expiryError, setExpiryError] = useState<string | null>(null);

  async function fetchResources(params: {
    kind: OperatorResourceKind;
    status: OperatorResourceStatusFilter;
    q: string;
    unpurgedOnly: boolean;
    offset: number;
  }) {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorBanner(null);
    try {
      const qs = new URLSearchParams({
        kind: params.kind,
        status: params.status,
        unpurged_only: params.unpurgedOnly ? "true" : "false",
        limit: String(data.limit),
        offset: String(params.offset),
      });
      if (params.q.trim()) {
        qs.set("q", params.q.trim());
      }

      const res = await fetch(`/api/operator/resources?${qs.toString()}`, {
        cache: "no-store",
      });
      const payload = (await res.json().catch(() => null)) as
        | (OperatorResourcesListResult & { ok?: boolean; code?: string; error?: string })
        | null;
      if (seq !== fetchSeqRef.current) return;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/resources")
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to load resources.");
      }

      setData({
        kind: payload.kind,
        resources: payload.resources,
        total: payload.total,
        limit: payload.limit,
        offset: payload.offset,
      });
      setSelectedIds([]);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to fetch resources.",
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }

  async function refreshCurrentPage() {
    await fetchResources({
      kind,
      status: statusFilter,
      q: appliedSearch,
      unpurgedOnly,
      offset: data.offset,
    });
  }

  async function handleKindChange(nextKind: OperatorResourceKind) {
    setKind(nextKind);
    setStatusFilter("all");
    setSelectedIds([]);
    await fetchResources({
      kind: nextKind,
      status: "all",
      q: appliedSearch,
      unpurgedOnly,
      offset: 0,
    });
  }

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nextQ = searchInput.trim();
    setAppliedSearch(nextQ);
    await fetchResources({
      kind,
      status: statusFilter,
      q: nextQ,
      unpurgedOnly,
      offset: 0,
    });
  }

  function toggleRowSelection(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  const allOnPageSelected =
    data.resources.length > 0 &&
    data.resources.every((row) => selectedIds.includes(row.id));

  function toggleSelectAllOnPage() {
    if (allOnPageSelected) {
      setSelectedIds([]);
      return;
    }
    setSelectedIds(data.resources.map((row) => row.id));
  }

  async function executeBulkBurn() {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const res = await fetch("/api/operator/resources/bulk-takedown", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_kind: kind,
          target_ids: selectedIds,
          reason: bulkReason.trim(),
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        found_count?: number;
        purged_count?: number;
        reports_actioned?: number;
        error?: string;
        code?: string;
      } | null;
      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setStepUpMode("bulk");
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Bulk takedown failed.");
      }

      toast.success(
        "Bulk takedown completed",
        `Processed ${payload.found_count ?? 0} resource(s), purged ${payload.purged_count ?? 0}, closed ${payload.reports_actioned ?? 0} report(s).`,
      );
      setBulkModalOpen(false);
      setBulkReason("");
      await refreshCurrentPage();
    } catch (err) {
      setBulkError(
        err instanceof Error ? err.message : "Bulk takedown failed.",
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleConfirmBulkBurn(e: React.FormEvent) {
    e.preventDefault();
    await executeBulkBurn();
  }

  async function executeSingleBurn() {
    if (!burnTarget) return;
    setBurnBusy(true);
    setBurnError(null);
    try {
      const res = await fetch("/api/operator/takedown", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_kind: burnTarget.kind,
          target_id: burnTarget.id,
          reason: burnReason.trim(),
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        new_status?: string | null;
        storage_purged?: boolean;
        error?: string;
        code?: string;
      } | null;
      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setStepUpMode("single");
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Burn & purge failed.");
      }

      toast.success(
        "Resource burned & purged",
        `${burnTarget.kind} marked ${payload.new_status ?? "removed"}.`,
      );
      setBurnTarget(null);
      setBurnReason("");
      await refreshCurrentPage();
    } catch (err) {
      setBurnError(err instanceof Error ? err.message : "Burn & purge failed.");
    } finally {
      setBurnBusy(false);
    }
  }

  async function handleConfirmSingleBurn(e: React.FormEvent) {
    e.preventDefault();
    await executeSingleBurn();
  }

  async function handleConfirmExpiry(e: React.FormEvent) {
    e.preventDefault();
    if (!expiryTarget) return;
    setExpiryBusy(true);
    setExpiryError(null);
    try {
      const res = await fetch("/api/operator/resources/expiry", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_kind: expiryTarget.kind,
          target_id: expiryTarget.id,
          action: expiryAction,
          extend_hours:
            expiryAction === "extend" ? Number(extendHours) : undefined,
          reason: expiryReason.trim(),
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        resource?: { expires_at: string; status: string };
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to update expiration.");
      }

      toast.success(
        expiryAction === "expire_now"
          ? "Resource expired immediately"
          : "Expiration extended",
        `${expiryTarget.id} -> ${formatShortTimestamp(payload.resource?.expires_at ?? null)}`,
      );
      setExpiryTarget(null);
      setExpiryReason("");
      await refreshCurrentPage();
    } catch (err) {
      setExpiryError(
        err instanceof Error ? err.message : "Unable to update expiration.",
      );
    } finally {
      setExpiryBusy(false);
    }
  }

  const pageStart = data.total === 0 ? 0 : data.offset + 1;
  const pageEnd = Math.min(data.offset + data.resources.length, data.total);

  return (
    <div className="space-y-6">
      <SectionHeader
        as="h1"
        eyebrow="Gateward Sentinel"
        title="Resources Explorer & Bulk Burn"
        description="Browse transfers, File Requests, and Client Rooms by lifecycle state, adjust expiration windows, or execute bulk burn and storage purges without accessing encrypted payloads."
      />

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Platform resources</CardTitle>
              <CardDescription>
                Zero-knowledge metadata only: IDs, statuses, owner emails, byte
                counts, purge state, and expiration timestamps.
              </CardDescription>
            </div>
            <div
              role="tablist"
              aria-label="Resource kind"
              className="inline-flex rounded-xl border border-border bg-elevated/60 p-1"
            >
              {KIND_TABS.map((tab, idx) => {
                const active = kind === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      kindTabRefs.current[idx] = el;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    disabled={loading}
                    onClick={() => void handleKindChange(tab.id)}
                    onKeyDown={(e) => {
                      let targetIdx = -1;
                      if (e.key === "ArrowRight") {
                        targetIdx = (idx + 1) % KIND_TABS.length;
                      } else if (e.key === "ArrowLeft") {
                        targetIdx =
                          (idx - 1 + KIND_TABS.length) % KIND_TABS.length;
                      } else if (e.key === "Home") {
                        targetIdx = 0;
                      } else if (e.key === "End") {
                        targetIdx = KIND_TABS.length - 1;
                      }
                      if (targetIdx < 0) return;
                      e.preventDefault();
                      const nextTab = KIND_TABS[targetIdx]!;
                      void handleKindChange(nextTab.id);
                      kindTabRefs.current[targetIdx]?.focus();
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-surface text-fg shadow-xs"
                        : "text-fg-secondary hover:text-fg"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {errorBanner && (
            <AlertBanner variant="danger" title="Resources query error">
              <p>{errorBanner}</p>
            </AlertBanner>
          )}

          <form
            onSubmit={handleSearchSubmit}
            className="grid gap-3 md:grid-cols-12 md:items-end"
          >
            <div className="md:col-span-5">
              <Input
                id="operator-resource-search"
                label="Search UUID or owner email"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Resource UUID or alice@example.com..."
              />
            </div>

            <div className="md:col-span-3">
              <Select
                id="operator-resource-status"
                label="Lifecycle status"
                value={statusFilter}
                onChange={(e) => {
                  const nextStatus = e.target
                    .value as OperatorResourceStatusFilter;
                  setStatusFilter(nextStatus);
                  void fetchResources({
                    kind,
                    status: nextStatus,
                    q: appliedSearch,
                    unpurgedOnly,
                    offset: 0,
                  });
                }}
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                {kind === "transfer" && <option value="pending">Pending</option>}
                <option value="expired">Expired</option>
                {kind !== "dropbox" && <option value="burned">Burned</option>}
                {kind === "dropbox" && <option value="closed">Closed</option>}
              </Select>
            </div>

            <div className="flex items-center pb-2 md:col-span-2">
              <Checkbox
                id="operator-unpurged-only"
                label="Unpurged only"
                checked={unpurgedOnly}
                onChange={(e) => {
                  const nextVal = e.target.checked;
                  setUnpurgedOnly(nextVal);
                  void fetchResources({
                    kind,
                    status: statusFilter,
                    q: appliedSearch,
                    unpurgedOnly: nextVal,
                    offset: 0,
                  });
                }}
              />
            </div>

            <div className="md:col-span-2">
              <Button
                type="submit"
                size="sm"
                loading={loading}
                className="w-full justify-center"
              >
                Search
              </Button>
            </div>
          </form>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3">
              <p className="text-xs font-medium text-fg">
                {selectedIds.length} resource(s) selected for bulk operation
                (max 50 per batch).
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedIds([])}
                >
                  Clear selection
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    setBulkReason("");
                    setBulkError(null);
                    setBulkModalOpen(true);
                  }}
                >
                  Bulk Burn & Purge ({selectedIds.length})
                </Button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full divide-y divide-border text-left text-xs">
              <thead className="bg-elevated/60 text-muted">
                <tr>
                  <th className="w-10 px-3 py-3">
                    <Checkbox
                      id="operator-resources-select-all"
                      label=""
                      aria-label="Select all resources on page"
                      checked={allOnPageSelected}
                      onChange={toggleSelectAllOnPage}
                    />
                  </th>
                  <th className="px-4 py-3 font-medium">Resource & owner</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Size & items</th>
                  <th className="px-4 py-3 font-medium">Storage</th>
                  <th className="px-4 py-3 font-medium">Expires / Created</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {data.resources.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-8 text-center text-sm text-muted"
                    >
                      No resources match the selected filters.
                    </td>
                  </tr>
                ) : (
                  data.resources.map((item) => {
                    const isChecked = selectedIds.includes(item.id);
                    const isTerminal =
                      item.status === "burned" || item.status === "closed";
                    return (
                      <tr key={item.id} className="align-top">
                        <td className="px-3 py-3">
                          <Checkbox
                            id={`resource-select-${item.id}`}
                            label=""
                            aria-label={`Select ${item.id}`}
                            checked={isChecked}
                            onChange={() => toggleRowSelection(item.id)}
                          />
                        </td>

                        <td className="px-4 py-3">
                          <p className="font-mono text-fg">{item.id}</p>
                          <p className="mt-0.5 text-fg-secondary">
                            {item.owner_email ?? "Anonymous guest"}
                            {item.organization_name
                              ? ` · ${item.organization_name}`
                              : ""}
                          </p>
                          {item.open_report_count > 0 && (
                            <div className="mt-1">
                              <Badge variant="danger">
                                {item.open_report_count} open abuse report
                                {item.open_report_count === 1 ? "" : "s"}
                              </Badge>
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          <Badge variant={badgeVariantForStatus(item.status)}>
                            {item.status}
                          </Badge>
                        </td>

                        <td className="px-4 py-3 text-fg-secondary">
                          <p className="font-medium text-fg">
                            {formatBytes(item.total_size_bytes)}
                          </p>
                          <p className="mt-0.5 text-muted">
                            {formatItemLabel(item.kind, item.item_count)}
                          </p>
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            <Badge
                              variant={
                                item.has_byos_storage ? "info" : "neutral"
                              }
                            >
                              {item.has_byos_storage
                                ? "Custom Storage"
                                : "Platform Storage"}
                            </Badge>
                          </div>
                          {item.kind !== "dropbox" && (
                            <p className="mt-1 text-muted">
                              {item.storage_purged_at
                                ? `Purged ${formatShortTimestamp(item.storage_purged_at)}`
                                : "Unpurged"}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap text-muted">
                          <p className="text-fg-secondary">
                            Exp: {formatShortTimestamp(item.expires_at)}
                          </p>
                          <p className="mt-0.5">
                            Add: {formatShortTimestamp(item.created_at)}
                          </p>
                        </td>

                        <td className="px-4 py-3 text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={loading || isTerminal}
                              onClick={() => {
                                setExpiryTarget(item);
                                setExpiryAction("expire_now");
                                setExtendHours("24");
                                setExpiryReason("");
                                setExpiryError(null);
                              }}
                            >
                              Expiry
                            </Button>
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              disabled={
                                loading ||
                                (item.kind === "dropbox" &&
                                  item.status === "closed") ||
                                (item.kind !== "dropbox" &&
                                  item.status === "burned" &&
                                  Boolean(item.storage_purged_at))
                              }
                              onClick={() => {
                                setBurnTarget(item);
                                setBurnReason("");
                                setBurnError(null);
                              }}
                            >
                              Burn & Purge
                            </Button>
                          </div>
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
              Showing {pageStart}–{pageEnd} of {data.total} {kind}s
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || data.offset <= 0}
                onClick={() =>
                  void fetchResources({
                    kind,
                    status: statusFilter,
                    q: appliedSearch,
                    unpurgedOnly,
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
                  void fetchResources({
                    kind,
                    status: statusFilter,
                    q: appliedSearch,
                    unpurgedOnly,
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

      {/* Bulk Takedown Modal */}
      <Modal
        isOpen={bulkModalOpen}
        onClose={() => {
          if (!bulkBusy) setBulkModalOpen(false);
        }}
        title="Confirm Bulk Burn & Purge"
        description={`Immediately burn/close ${selectedIds.length} selected ${kind} resource(s), purge object storage chunks, and action linked open abuse reports.`}
        preventClose={bulkBusy}
      >
        <form onSubmit={handleConfirmBulkBurn} className="space-y-4">
          {bulkError && (
            <AlertBanner variant="danger" title="Bulk takedown failed">
              <p>{bulkError}</p>
            </AlertBanner>
          )}
          <Textarea
            id="bulk-burn-reason"
            label="Operator audit reason"
            required
            minLength={3}
            maxLength={300}
            rows={3}
            value={bulkReason}
            onChange={(e) => setBulkReason(e.target.value)}
            placeholder="Describe why these resources are being removed..."
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={bulkBusy}
              onClick={() => setBulkModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={bulkBusy}
              disabled={bulkReason.trim().length < 3}
            >
              Confirm Bulk Burn ({selectedIds.length})
            </Button>
          </div>
        </form>
      </Modal>

      {/* Single Burn Modal */}
      <Modal
        isOpen={Boolean(burnTarget)}
        onClose={() => {
          if (!burnBusy) setBurnTarget(null);
        }}
        title="Confirm Burn & Purge"
        description={
          burnTarget
            ? `Burn ${burnTarget.kind} ${burnTarget.id} and purge stored ciphertexts.`
            : undefined
        }
        preventClose={burnBusy}
      >
        <form onSubmit={handleConfirmSingleBurn} className="space-y-4">
          {burnError && (
            <AlertBanner variant="danger" title="Takedown failed">
              <p>{burnError}</p>
            </AlertBanner>
          )}
          <Textarea
            id="single-burn-reason"
            label="Operator audit reason"
            required
            minLength={3}
            maxLength={300}
            rows={3}
            value={burnReason}
            onChange={(e) => setBurnReason(e.target.value)}
            placeholder="Reason for burning/closing this resource..."
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={burnBusy}
              onClick={() => setBurnTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={burnBusy}
              disabled={burnReason.trim().length < 3}
            >
              Confirm Burn
            </Button>
          </div>
        </form>
      </Modal>

      {/* Expiry Modal */}
      <Modal
        isOpen={Boolean(expiryTarget)}
        onClose={() => {
          if (!expiryBusy) setExpiryTarget(null);
        }}
        title="Update resource expiration"
        description={
          expiryTarget
            ? `Adjust expiration for ${expiryTarget.kind} ${expiryTarget.id}. Extensions are capped at 30 days from now.`
            : undefined
        }
        preventClose={expiryBusy}
      >
        <form onSubmit={handleConfirmExpiry} className="space-y-4">
          {expiryError && (
            <AlertBanner variant="danger" title="Expiry update failed">
              <p>{expiryError}</p>
            </AlertBanner>
          )}
          <Select
            id="expiry-action-select"
            label="Expiration action"
            value={expiryAction}
            onChange={(e) =>
              setExpiryAction(e.target.value as "expire_now" | "extend")
            }
          >
            <option value="expire_now">Force Expire Now</option>
            <option value="extend">Extend Expiration Window</option>
          </Select>

          {expiryAction === "extend" && (
            <Input
              id="expiry-extend-hours"
              type="number"
              min={1}
              max={720}
              required
              label="Extend by (hours)"
              hint="1 to 720 hours (capped at 30 days from current time)."
              value={extendHours}
              onChange={(e) => setExtendHours(e.target.value)}
            />
          )}

          <Textarea
            id="expiry-reason"
            label="Operator audit reason"
            required
            minLength={3}
            maxLength={300}
            rows={2}
            value={expiryReason}
            onChange={(e) => setExpiryReason(e.target.value)}
            placeholder="e.g. Support ticket extension or immediate expiry request"
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={expiryBusy}
              onClick={() => setExpiryTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              loading={expiryBusy}
              disabled={expiryReason.trim().length < 3}
            >
              Save Expiration
            </Button>
          </div>
        </form>
      </Modal>

      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => setStepUpOpen(false)}
        actionDescription={
          stepUpMode === "single"
            ? "Confirm your operator identity before executing burn & purge on this resource."
            : `Confirm your operator identity before executing bulk burn & purge on ${selectedIds.length} resources.`
        }
        onVerified={async () => {
          setStepUpOpen(false);
          if (stepUpMode === "single") {
            await executeSingleBurn();
          } else {
            await executeBulkBurn();
          }
        }}
      />
    </div>
  );
}
