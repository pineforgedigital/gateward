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
  Input,
  Modal,
  SectionHeader,
  Textarea,
  useToast,
} from "@/components/ui";
import { formatBytes, formatShortTimestamp } from "@/lib/operator/format";
import type {
  OperatorOrgsListResult,
  OperatorOrgSummary,
} from "@/lib/operator/phase2-service";

interface OperatorOrgsConsoleProps {
  initialData: OperatorOrgsListResult;
}

export function OperatorOrgsConsole({ initialData }: OperatorOrgsConsoleProps) {
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<OperatorOrgsListResult>(initialData);
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Portal toggle modal
  const [portalTarget, setPortalTarget] = useState<OperatorOrgSummary | null>(
    null,
  );
  const [portalReason, setPortalReason] = useState("");
  const [portalBusy, setPortalBusy] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  async function fetchOrgs(params: { q: string; offset: number }) {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorBanner(null);
    try {
      const qs = new URLSearchParams({
        limit: String(data.limit),
        offset: String(params.offset),
      });
      if (params.q.trim()) {
        qs.set("q", params.q.trim());
      }
      const res = await fetch(`/api/operator/orgs?${qs.toString()}`, {
        cache: "no-store",
      });
      const payload = (await res.json().catch(() => null)) as
        | (OperatorOrgsListResult & { ok?: boolean; code?: string; error?: string })
        | null;
      if (seq !== fetchSeqRef.current) return;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/orgs")
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to load organizations.");
      }

      setData({
        orgs: payload.orgs,
        total: payload.total,
        limit: payload.limit,
        offset: payload.offset,
      });
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to load organizations.",
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nextQ = searchInput.trim();
    setAppliedSearch(nextQ);
    await fetchOrgs({ q: nextQ, offset: 0 });
  }

  async function handleConfirmPortalToggle(e: React.FormEvent) {
    e.preventDefault();
    if (!portalTarget) return;
    setPortalBusy(true);
    setPortalError(null);
    const nextEnabled = !portalTarget.portal_enabled;
    try {
      const res = await fetch(
        `/api/operator/orgs/${encodeURIComponent(portalTarget.id)}/portal`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            portal_enabled: nextEnabled,
            reason: portalReason.trim(),
          }),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error ?? "Unable to update organization Firm Portal.",
        );
      }

      toast.success(
        nextEnabled ? "Firm Portal enabled" : "Firm Portal disabled",
        portalTarget.name,
      );
      setPortalTarget(null);
      setPortalReason("");
      await fetchOrgs({ q: appliedSearch, offset: data.offset });
    } catch (err) {
      setPortalError(
        err instanceof Error ? err.message : "Unable to update Firm Portal.",
      );
    } finally {
      setPortalBusy(false);
    }
  }

  const pageStart = data.total === 0 ? 0 : data.offset + 1;
  const pageEnd = Math.min(data.offset + data.orgs.length, data.total);

  return (
    <div className="space-y-6">
      <SectionHeader
        as="h1"
        eyebrow="Gateward Sentinel"
        title="Organizations Overview"
        description="Inspect multi-seat workspaces, verified custom domains, Custom Storage status, and toggle public Firm Portals immediately when needed."
      />

      <Card>
        <CardHeader>
          <CardTitle>Organization directory</CardTitle>
          <CardDescription>
            Metadata-only view: workspace names, slugs, owner emails, aggregate
            seat/resource counts, and verified domain hostnames.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {errorBanner && (
            <AlertBanner variant="danger" title="Organizations error">
              <p>{errorBanner}</p>
            </AlertBanner>
          )}

          <form
            onSubmit={handleSearchSubmit}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="flex-1">
              <Input
                id="operator-org-search"
                label="Search organization name, slug, or owner email"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="acme, acme-legal, or owner@acme.com..."
              />
            </div>
            <Button type="submit" size="sm" loading={loading}>
              Search
            </Button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full divide-y divide-border text-left text-xs">
              <thead className="bg-elevated/60 text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Organization</th>
                  <th className="px-4 py-3 font-medium">Owner</th>
                  <th className="px-4 py-3 font-medium">Members</th>
                  <th className="px-4 py-3 font-medium">Firm Portal</th>
                  <th className="px-4 py-3 font-medium">
                    Storage & custom domains
                  </th>
                  <th className="px-4 py-3 font-medium">Created</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {data.orgs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-8 text-center text-sm text-muted"
                    >
                      No organizations match the search query.
                    </td>
                  </tr>
                ) : (
                  data.orgs.map((org) => (
                    <tr key={org.id} className="align-top">
                      <td className="px-4 py-3">
                        <p className="font-medium text-fg">{org.name}</p>
                        <p className="mt-0.5 font-mono text-muted">
                          /{org.slug} · {org.id}
                        </p>
                      </td>

                      <td className="px-4 py-3 text-fg-secondary">
                        {org.owner_email}
                      </td>

                      <td className="px-4 py-3 text-fg-secondary">
                        <p className="font-medium text-fg">
                          {org.active_member_count} active
                        </p>
                        <p className="mt-0.5 text-muted">
                          {org.pending_member_count} pending
                        </p>
                      </td>

                      <td className="px-4 py-3">
                        <Badge
                          variant={org.portal_enabled ? "success" : "neutral"}
                        >
                          {org.portal_enabled ? "Enabled" : "Disabled"}
                        </Badge>
                        {org.portal_slug && (
                          <p className="mt-1 font-mono text-muted">
                            /p/{org.portal_slug}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={org.has_byos_enabled ? "info" : "neutral"}
                          >
                            {org.has_byos_enabled
                              ? "Custom Storage"
                              : "Platform Storage"}
                          </Badge>
                          <span className="font-medium text-fg">
                            {formatBytes(org.active_storage_bytes)}
                          </span>
                        </div>
                        <p className="mt-1 text-muted">
                          {org.active_dropbox_count} file requests ·{" "}
                          {org.active_room_count} rooms
                        </p>
                        {org.verified_custom_domains.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {org.verified_custom_domains.map((host) => (
                              <Badge key={host} variant="accent">
                                <span className="font-mono">{host}</span>
                              </Badge>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap text-muted">
                        {formatShortTimestamp(org.created_at)}
                      </td>

                      <td className="px-4 py-3 text-right">
                        <Button
                          type="button"
                          variant={org.portal_enabled ? "danger" : "outline"}
                          size="sm"
                          disabled={loading}
                          onClick={() => {
                            setPortalTarget(org);
                            setPortalReason("");
                            setPortalError(null);
                          }}
                        >
                          {org.portal_enabled
                            ? "Disable Portal"
                            : "Enable Portal"}
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-muted">
            <span>
              Showing {pageStart}–{pageEnd} of {data.total} organizations
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || data.offset <= 0}
                onClick={() =>
                  void fetchOrgs({
                    q: appliedSearch,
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
                  void fetchOrgs({
                    q: appliedSearch,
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

      {/* Firm Portal Toggle Modal */}
      <Modal
        isOpen={Boolean(portalTarget)}
        onClose={() => {
          if (!portalBusy) setPortalTarget(null);
        }}
        title={
          portalTarget?.portal_enabled
            ? "Disable organization Firm Portal?"
            : "Enable organization Firm Portal?"
        }
        description={
          portalTarget
            ? `${portalTarget.portal_enabled ? "Disabling" : "Enabling"} the public Firm Portal for ${portalTarget.name} takes effect immediately.`
            : undefined
        }
        preventClose={portalBusy}
      >
        <form onSubmit={handleConfirmPortalToggle} className="space-y-4">
          {portalError && (
            <AlertBanner variant="danger" title="Portal update failed">
              <p>{portalError}</p>
            </AlertBanner>
          )}
          <Textarea
            id="org-portal-reason"
            label="Operator audit reason"
            required
            minLength={3}
            maxLength={300}
            rows={3}
            value={portalReason}
            onChange={(e) => setPortalReason(e.target.value)}
            placeholder="Reason for toggling this organization's Firm Portal..."
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={portalBusy}
              onClick={() => setPortalTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={portalTarget?.portal_enabled ? "danger" : "primary"}
              size="sm"
              loading={portalBusy}
              disabled={portalReason.trim().length < 3}
            >
              {portalTarget?.portal_enabled
                ? "Disable Firm Portal"
                : "Enable Firm Portal"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
