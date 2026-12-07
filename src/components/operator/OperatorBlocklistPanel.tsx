"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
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
  SectionHeader,
  Select,
  useToast,
} from "@/components/ui";
import type {
  OperatorBlocklistEntry,
  OperatorBlocklistListResult,
} from "@/lib/operator/blocklist";
import { formatShortTimestamp } from "@/lib/operator/format";

interface OperatorBlocklistPanelProps {
  initialData: OperatorBlocklistListResult;
}

export function OperatorBlocklistPanel({
  initialData,
}: OperatorBlocklistPanelProps) {
  const router = useRouter();
  const toast = useToast();
  const [entries, setEntries] = useState<readonly OperatorBlocklistEntry[]>(
    initialData.entries,
  );
  const [total, setTotal] = useState(initialData.total);
  const [includeRevoked, setIncludeRevoked] = useState(false);
  const [kindFilter, setKindFilter] = useState<"all" | "ip_hash" | "email_domain">(
    "all",
  );
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Add form state
  const [addKind, setAddKind] = useState<"email_domain" | "ip_raw">(
    "email_domain",
  );
  const [targetValue, setTargetValue] = useState("");
  const [reason, setReason] = useState("");
  const [expiresHours, setExpiresHours] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingAddRetry, setPendingAddRetry] = useState(false);
  const fetchSeqRef = useRef(0);

  const fetchBlocklist = useCallback(
    async (nextIncludeRevoked: boolean, nextKind: string) => {
      const seq = ++fetchSeqRef.current;
      setLoading(true);
      setErrorBanner(null);
      try {
        const qs = new URLSearchParams({
          include_revoked: nextIncludeRevoked ? "true" : "false",
          kind: nextKind,
          limit: "50",
          offset: "0",
        });
        const res = await fetch(`/api/operator/blocklist?${qs.toString()}`, {
          cache: "no-store",
        });
        const payload = (await res.json().catch(() => null)) as
          | (OperatorBlocklistListResult & { ok?: boolean; code?: string; error?: string })
          | null;
        if (seq !== fetchSeqRef.current) return;
        if (
          redirectIfOperatorUnlockRequired(res, payload, router, "/operator/safety")
        ) {
          return;
        }
        if (!res.ok || !payload?.ok) {
          throw new Error(payload?.error ?? "Unable to load blocklist.");
        }

        setEntries(payload.entries);
        setTotal(payload.total);
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to load blocklist.",
        );
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [router],
  );

  useEffect(() => {
    function handleRefreshEvent() {
      void fetchBlocklist(includeRevoked, kindFilter);
    }
    window.addEventListener(
      "gateward:operator-blocklist-updated",
      handleRefreshEvent,
    );
    return () => {
      window.removeEventListener(
        "gateward:operator-blocklist-updated",
        handleRefreshEvent,
      );
    };
  }, [fetchBlocklist, includeRevoked, kindFilter]);

  async function executeAddSubmit() {
    setAddBusy(true);
    setErrorBanner(null);
    try {
      const parsedExpiry =
        expiresHours.trim().length > 0 ? Number(expiresHours) : null;
      const body =
        addKind === "email_domain"
          ? {
              kind: "email_domain",
              domain: targetValue.trim(),
              reason: reason.trim(),
              expires_hours: parsedExpiry,
            }
          : {
              kind: "ip_raw",
              ip: targetValue.trim(),
              reason: reason.trim(),
              expires_hours: parsedExpiry,
            };

      const res = await fetch("/api/operator/blocklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        entry?: OperatorBlocklistEntry;
        error?: string;
      } | null;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/safety")
      ) {
        return;
      }
      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setPendingAddRetry(true);
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !payload?.ok || !payload.entry) {
        throw new Error(payload?.error ?? "Unable to add blocklist entry.");
      }

      toast.success(
        "Blocklist rule added",
        `${payload.entry.kind === "ip_hash" ? "IP hash" : "Email domain"}: ${payload.entry.value_display}`,
      );
      setTargetValue("");
      setReason("");
      setExpiresHours("");
      await fetchBlocklist(includeRevoked, kindFilter);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Unable to add blocklist entry.",
      );
    } finally {
      setAddBusy(false);
    }
  }

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    await executeAddSubmit();
  }

  async function handleRevoke(entry: OperatorBlocklistEntry) {
    setRevokingId(entry.id);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/operator/blocklist/${encodeURIComponent(entry.id)}`,
        { method: "DELETE" },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to revoke blocklist entry.");
      }

      toast.success("Blocklist rule revoked", entry.value_display);
      await fetchBlocklist(includeRevoked, kindFilter);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to revoke entry.",
      );
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        as="h2"
        eyebrow="Abuse Prevention"
        title="IP & Email-Domain Blocklist"
        description="Block abusive networks (stored strictly as salted HMAC-SHA-256 IP hashes) and disposable email domains from public signups, guest uploads, and abuse report spam."
      />

      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <CardTitle>Active &amp; historical blocklist rules</CardTitle>
            <CardDescription>
              Raw IPv4/IPv6 addresses are hashed immediately server-side and are
              never written to Postgres. Showing {entries.length} of {total}{" "}
              matching entries.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Select
              id="blocklist-kind-filter"
              label="Rule type"
              value={kindFilter}
              onChange={(e) => {
                const next = e.target.value as
                  | "all"
                  | "ip_hash"
                  | "email_domain";
                setKindFilter(next);
                void fetchBlocklist(includeRevoked, next);
              }}
            >
              <option value="all">All rules</option>
              <option value="ip_hash">IP hashes</option>
              <option value="email_domain">Email domains</option>
            </Select>
            <div className="pt-4">
              <Checkbox
                id="blocklist-include-revoked"
                label="Show revoked/expired"
                checked={includeRevoked}
                onChange={(e) => {
                  const next = e.target.checked;
                  setIncludeRevoked(next);
                  void fetchBlocklist(next, kindFilter);
                }}
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          {errorBanner && (
            <AlertBanner variant="danger" title="Blocklist error">
              <p>{errorBanner}</p>
            </AlertBanner>
          )}

          {/* Add Blocklist Entry Form */}
          <form
            onSubmit={handleAddSubmit}
            className="grid gap-3 rounded-xl border border-border bg-elevated/30 p-4 md:grid-cols-12 md:items-end"
          >
            <div className="md:col-span-2">
              <Select
                id="blocklist-add-kind"
                label="Type"
                value={addKind}
                onChange={(e) =>
                  setAddKind(e.target.value as "email_domain" | "ip_raw")
                }
              >
                <option value="email_domain">Email domain</option>
                <option value="ip_raw">IP address</option>
              </Select>
            </div>
            <div className="md:col-span-3">
              <Input
                id="blocklist-add-value"
                label={
                  addKind === "email_domain"
                    ? "Domain name"
                    : "IPv4 or IPv6 (hashed server-side)"
                }
                required
                value={targetValue}
                onChange={(e) => setTargetValue(e.target.value)}
                placeholder={
                  addKind === "email_domain"
                    ? "tempmail.example"
                    : "203.0.113.42"
                }
              />
            </div>
            <div className="md:col-span-4">
              <Input
                id="blocklist-add-reason"
                label="Reason"
                required
                minLength={3}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Repeated phishing or credential-stuffing abuse"
              />
            </div>
            <div className="md:col-span-2">
              <Input
                id="blocklist-add-expires"
                type="number"
                min={1}
                max={8760}
                label="TTL hours (optional)"
                value={expiresHours}
                onChange={(e) => setExpiresHours(e.target.value)}
                placeholder="Permanent"
              />
            </div>
            <div className="md:col-span-1">
              <Button
                type="submit"
                size="sm"
                loading={addBusy}
                disabled={addBusy || loading}
                className="w-full justify-center"
              >
                Ban
              </Button>
            </div>
          </form>

          {/* Blocklist Table */}
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full divide-y divide-border text-left text-xs">
              <thead className="bg-elevated/60 text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Target</th>
                  <th className="px-4 py-3 font-medium">Reason</th>
                  <th className="px-4 py-3 font-medium">Expires / Status</th>
                  <th className="px-4 py-3 font-medium">Created</th>
                  <th className="px-4 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {entries.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-6 text-center text-sm text-muted"
                    >
                      No blocklist rules match the current filter.
                    </td>
                  </tr>
                ) : (
                  entries.map((entry) => (
                    <tr key={entry.id} className="align-top">
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            entry.kind === "ip_hash" ? "warning" : "accent"
                          }
                        >
                          {entry.kind === "ip_hash" ? "IP hash" : "Domain"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-fg">
                        {entry.value_display}
                      </td>
                      <td className="px-4 py-3 max-w-sm text-fg-secondary">
                        {entry.reason}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {entry.revoked_at ? (
                          <Badge variant="neutral">
                            Revoked {formatShortTimestamp(entry.revoked_at)}
                          </Badge>
                        ) : entry.expires_at ? (
                          <span className="text-fg-secondary">
                            {formatShortTimestamp(entry.expires_at)}
                          </span>
                        ) : (
                          <Badge variant="danger">Permanent</Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-muted">
                        <p>{formatShortTimestamp(entry.created_at)}</p>
                        {entry.created_by_email && (
                          <p className="mt-0.5">{entry.created_by_email}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {entry.revoked_at ? (
                          <span className="text-muted">—</span>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            loading={revokingId === entry.id}
                            disabled={revokingId !== null || loading}
                            onClick={() => void handleRevoke(entry)}
                          >
                            Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => {
          setStepUpOpen(false);
          setPendingAddRetry(false);
        }}
        actionDescription="Confirm your operator identity before adding a network or email-domain blocklist rule."
        onVerified={async () => {
          const shouldRetry = pendingAddRetry;
          setStepUpOpen(false);
          setPendingAddRetry(false);
          if (shouldRetry) {
            await executeAddSubmit();
          }
        }}
      />
    </div>
  );
}
