"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  ConfirmModal,
  CopyButton,
  HelpTip,
  Input,
  StatusBadge,
} from "@/components/ui";

interface OrgCustomDomainItem {
  id: string;
  organizationId: string;
  hostname: string;
  txtRecordName: string;
  verificationToken: string;
  status: "pending" | "verified";
  verifiedAt: string | null;
  createdAt: string;
  sslStatus?: string | null;
  validationErrors?: string[];
  caaBlockedAuthority?: string | null;
  cnameTarget?: string;
}

const DEFAULT_CNAME_TARGET = "custom.gateward.dev";

export function OrgDomainsPanel({
  organizationId,
  canEdit,
}: {
  organizationId: string;
  canEdit: boolean;
}) {
  const [domains, setDomains] = useState<OrgCustomDomainItem[]>([]);
  const [cnameTarget, setCnameTarget] = useState(DEFAULT_CNAME_TARGET);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [hostnameInput, setHostnameInput] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pendingDeleteDomain, setPendingDeleteDomain] =
    useState<OrgCustomDomainItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchDomainsList = useCallback(async () => {
    const res = await fetch(`/api/orgs/${organizationId}/domains`, {
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as {
      domains?: OrgCustomDomainItem[];
      cnameTarget?: string;
    };
  }, [organizationId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await fetchDomainsList();
        if (!active) return;
        setDomains(data.domains ?? []);
        if (data.cnameTarget) {
          setCnameTarget(data.cnameTarget);
        }
        setLoadFailed(false);
      } catch {
        if (!active) return;
        setLoadFailed(true);
        setError(
          "Unable to load custom web addresses right now. Reload before making changes.",
        );
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchDomainsList]);

  async function handleRefreshStatus(domainId: string) {
    if (busyKey) return;
    setBusyKey(`status-${domainId}`);
    setError(null);
    setNotice(null);
    try {
      const data = await fetchDomainsList();
      setDomains(data.domains ?? []);
      if (data.cnameTarget) {
        setCnameTarget(data.cnameTarget);
      }
      const updated = (data.domains ?? []).find((d) => d.id === domainId);
      if (updated?.sslStatus === "active") {
        setNotice(`${updated.hostname} is live with HTTPS.`);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to check live HTTPS status right now.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddDomain(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || busyKey || !hostnameInput.trim()) return;
    setBusyKey("add");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/orgs/${organizationId}/domains`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostname: hostnameInput.trim() }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        domain?: OrgCustomDomainItem;
        cnameTarget?: string;
      } | null;
      if (!res.ok || !data?.domain) {
        throw new Error(data?.error ?? "Failed to add custom web address.");
      }
      if (data.cnameTarget) {
        setCnameTarget(data.cnameTarget);
      }
      setDomains((prev) => [data.domain!, ...prev]);
      setHostnameInput("");
      setNotice(
        `Added ${data.domain.hostname}. Follow the 3 steps below to turn it on.`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to add web address.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleVerify(domain: OrgCustomDomainItem) {
    if (!canEdit || busyKey) return;
    setBusyKey(`verify-${domain.id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/orgs/${organizationId}/domains/${domain.id}/verify`,
        { method: "POST" },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        domain?: OrgCustomDomainItem;
      } | null;
      if (!res.ok || !data?.domain) {
        throw new Error(
          data?.error ??
            "Could not verify DNS yet. Wait a minute after saving the records and try again.",
        );
      }
      setDomains((prev) =>
        prev.map((d) => (d.id === domain.id ? data.domain! : d)),
      );
      if (data.domain.caaBlockedAuthority) {
        setNotice(
          `Verified ownership of ${data.domain.hostname}. One quick DNS step is needed below to finish HTTPS setup.`,
        );
      } else if (data.domain.sslStatus && data.domain.sslStatus !== "active") {
        setNotice(
          `Verified ${data.domain.hostname}. Cloudflare is setting up automatic HTTPS (usually 1–5 minutes). Click Check status to refresh.`,
        );
      } else {
        setNotice(
          `Verified ${data.domain.hostname}. HTTPS turns on automatically once your DNS record propagates (usually 1–5 minutes).`,
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to verify domain.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDelete(domain: OrgCustomDomainItem) {
    if (!canEdit || busyKey) return;
    setBusyKey(`delete-${domain.id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/orgs/${organizationId}/domains/${domain.id}`,
        { method: "DELETE" },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to remove custom web address.");
      }
      setDomains((prev) => prev.filter((d) => d.id !== domain.id));
      setNotice(`Removed ${domain.hostname}.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to remove web address.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  if (!loaded && !canEdit) {
    return null;
  }

  if (!loaded) {
    return (
      <div
        className="space-y-3 rounded-xl border border-border bg-canvas p-4"
        aria-busy="true"
      >
        <span className="sr-only">Loading custom web addresses...</span>
        <div className="gw-skeleton h-4 w-44" />
        <div className="gw-skeleton h-12 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-canvas p-4 sm:p-5">
      <div className="space-y-1">
        <div className="flex items-center gap-1.5">
          <p className="text-sm font-semibold text-fg">Custom web address</p>
          <HelpTip
            title="Custom web address"
            label="About custom web addresses"
            text="Lets clients visit upload.yourfirm.com instead of gateward.dev. Only your team's File Requests and Firm Portal will work on that address. HTTPS certificates renew automatically."
          />
        </div>
        <p className="text-xs leading-relaxed text-muted">
          Use your own web address (like{" "}
          <span className="font-mono text-fg-secondary">
            upload.yourfirm.com
          </span>
          ) on client File Request links instead of{" "}
          <span className="font-mono text-fg-secondary">gateward.dev</span>. Use
          a subdomain — not your main website address.
        </p>
      </div>

      {error && (
        <AlertBanner variant="danger" onDismiss={() => setError(null)}>
          {error}
        </AlertBanner>
      )}
      {notice && (
        <AlertBanner variant="success" onDismiss={() => setNotice(null)}>
          {notice}
        </AlertBanner>
      )}

      {canEdit && (
        <form onSubmit={handleAddDomain} className="flex flex-wrap gap-2">
          <Input
            type="text"
            required
            monospace
            value={hostnameInput}
            onChange={(e) => setHostnameInput(e.target.value)}
            placeholder="upload.yourfirm.com"
            aria-label="Custom web address"
            wrapperClassName="min-w-56 flex-1"
            className="py-1.5 text-xs"
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={busyKey === "add"}
            disabled={busyKey !== null || loadFailed}
          >
            {busyKey === "add" ? "Adding..." : "Add address"}
          </Button>
        </form>
      )}

      {domains.length === 0 && (
        <div className="rounded-lg border border-border bg-surface p-3.5 text-xs text-muted">
          <p className="font-medium text-fg-secondary">How setup works</p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-4">
            <li>Enter a subdomain you own above (for example, <span className="font-mono text-fg-secondary">upload.yourfirm.com</span>).</li>
            <li>Copy two short DNS records into your domain provider (Cloudflare, GoDaddy, Namecheap, Squarespace, etc.).</li>
            <li>Click <span className="font-medium text-fg-secondary">Verify &amp; Activate</span>. HTTPS turns on automatically — no manual approval needed.</li>
          </ol>
        </div>
      )}

      {domains.length > 0 && (
        <ul className="space-y-3 text-xs">
          {domains.map((domain) => {
            const target = domain.cnameTarget || cnameTarget;
            const validationErrors = domain.validationErrors ?? [];
            const hasSslIssue =
              domain.status === "verified" &&
              (validationErrors.length > 0 ||
                domain.sslStatus === "validation_timed_out" ||
                domain.sslStatus === "deleted");
            const isSslPending =
              domain.status === "verified" &&
              !hasSslIssue &&
              Boolean(domain.sslStatus) &&
              domain.sslStatus !== "active";
            const caaAuthority = domain.caaBlockedAuthority ?? null;

            return (
              <li
                key={domain.id}
                className="space-y-3 rounded-xl border border-border bg-surface p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-fg">
                      {domain.hostname}
                    </span>
                    {domain.status === "pending" ? (
                      <StatusBadge status="pending" label="Waiting for DNS" />
                    ) : hasSslIssue ? (
                      <Badge variant="warning" size="sm">
                        Action needed
                      </Badge>
                    ) : isSslPending ? (
                      <Badge variant="warning" size="sm">
                        Setting up HTTPS
                      </Badge>
                    ) : (
                      <StatusBadge status="verified" label="Active" />
                    )}
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-2">
                      {domain.status === "pending" && (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={busyKey !== null}
                          onClick={() => void handleVerify(domain)}
                        >
                          {busyKey === `verify-${domain.id}`
                            ? "Checking DNS..."
                            : "Verify & Activate"}
                        </Button>
                      )}
                      {domain.status === "verified" &&
                        (hasSslIssue || isSslPending) && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={busyKey !== null}
                            onClick={() => void handleRefreshStatus(domain.id)}
                          >
                            {busyKey === `status-${domain.id}`
                              ? "Checking..."
                              : "Check status"}
                          </Button>
                        )}
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        disabled={busyKey !== null}
                        onClick={() => setPendingDeleteDomain(domain)}
                      >
                        Remove
                      </Button>
                    </div>
                  )}
                </div>

                {domain.status === "verified" && hasSslIssue && (
                  <div className="space-y-3 rounded-lg border border-warning/30 bg-warning-soft/50 p-3.5 text-xs">
                    {caaAuthority ? (
                      <>
                        <div className="space-y-1">
                          <p className="font-semibold text-fg">
                            Your domain&apos;s CAA record is blocking automatic HTTPS
                          </p>
                          <p className="text-[11px] leading-relaxed text-fg-secondary">
                            Some DNS providers (such as Vercel, Squarespace, or
                            corporate DNS) restrict which certificate providers
                            can issue HTTPS for your domain. Add this one DNS
                            record so Gateward can turn on HTTPS automatically:
                          </p>
                        </div>

                        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
                          <table className="w-full min-w-[460px] divide-y divide-border text-left text-[11px]">
                            <thead className="bg-canvas/70 text-muted">
                              <tr>
                                <th className="px-3 py-2 font-medium">Type</th>
                                <th className="px-3 py-2 font-medium">Host / Name</th>
                                <th className="px-3 py-2 font-medium">Value</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              <tr>
                                <td className="px-3 py-2.5 font-mono font-semibold text-fg">
                                  CAA
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono break-all text-fg">
                                      {domain.hostname}
                                    </span>
                                    <CopyButton
                                      value={domain.hostname}
                                      label="Copy"
                                      copiedLabel="Copied"
                                      size="sm"
                                      onError={setError}
                                    />
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono break-all text-fg">
                                      {`0 issue "${caaAuthority}"`}
                                    </span>
                                    <CopyButton
                                      value={`0 issue "${caaAuthority}"`}
                                      label="Copy"
                                      copiedLabel="Copied"
                                      size="sm"
                                      onError={setError}
                                    />
                                  </div>
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>

                        <p className="text-[11px] text-fg-secondary">
                          After saving the record, wait about 1 minute and click{" "}
                          <span className="font-medium text-fg">Check status</span>.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="font-semibold text-fg">
                          HTTPS setup needs attention
                        </p>
                        {validationErrors.length > 0 && (
                          <ul className="list-disc space-y-1 pl-4 text-[11px] text-fg-secondary">
                            {validationErrors.map((msg) => (
                              <li key={msg}>{msg}</li>
                            ))}
                          </ul>
                        )}
                        <p className="text-[11px] text-fg-secondary">
                          Confirm your <span className="font-mono">CNAME</span>{" "}
                          record points to{" "}
                          <span className="font-mono text-fg">{target}</span>{" "}
                          (DNS-only / grey cloud if using Cloudflare), then click{" "}
                          <span className="font-medium text-fg">Check status</span>.
                        </p>
                      </>
                    )}
                  </div>
                )}

                {domain.status === "verified" && isSslPending && (
                  <p className="text-[11px] text-muted">
                    Domain verified. Cloudflare is setting up automatic HTTPS
                    (usually 1–5 minutes). Click{" "}
                    <span className="font-medium text-fg-secondary">
                      Check status
                    </span>{" "}
                    to refresh.
                  </p>
                )}

                {domain.status === "verified" && !hasSslIssue && !isSslPending && (
                  <p className="text-[11px] text-muted">
                    Client links and your Firm Portal are live at{" "}
                    <span className="font-mono text-fg-secondary">
                      https://{domain.hostname}
                    </span>
                    .
                  </p>
                )}

                {domain.status === "pending" && (
                  <div className="space-y-3 rounded-lg border border-border bg-canvas p-3.5">
                    <div className="space-y-1">
                      <p className="font-semibold text-fg">
                        Step 1: Open DNS settings at your domain provider
                      </p>
                      <p className="text-[11px] text-muted">
                        Sign in to Cloudflare, GoDaddy, Namecheap, Squarespace,
                        or wherever you bought your domain, and open DNS
                        records.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <p className="font-semibold text-fg">
                        Step 2: Add these two DNS records
                      </p>
                      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
                        <table className="w-full min-w-[540px] divide-y divide-border text-left text-[11px]">
                          <thead className="bg-canvas/70 text-muted">
                            <tr>
                              <th className="px-3 py-2 font-medium">Type</th>
                              <th className="px-3 py-2 font-medium">Host / Name</th>
                              <th className="px-3 py-2 font-medium">Value / Target</th>
                              <th className="px-3 py-2 font-medium">Purpose</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            <tr>
                              <td className="px-3 py-2.5 font-mono font-semibold text-fg">
                                TXT
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono break-all text-fg">
                                    {domain.txtRecordName}
                                  </span>
                                  <CopyButton
                                    value={domain.txtRecordName}
                                    label="Copy"
                                    copiedLabel="Copied"
                                    size="sm"
                                    onError={setError}
                                  />
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono break-all text-fg">
                                    {domain.verificationToken}
                                  </span>
                                  <CopyButton
                                    value={domain.verificationToken}
                                    label="Copy"
                                    copiedLabel="Copied"
                                    size="sm"
                                    onError={setError}
                                  />
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-muted">
                                Proves ownership
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-2.5 font-mono font-semibold text-fg">
                                CNAME
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono break-all text-fg">
                                    {domain.hostname}
                                  </span>
                                  <CopyButton
                                    value={domain.hostname}
                                    label="Copy"
                                    copiedLabel="Copied"
                                    size="sm"
                                    onError={setError}
                                  />
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono break-all text-fg">
                                    {target}
                                  </span>
                                  <CopyButton
                                    value={target}
                                    label="Copy"
                                    copiedLabel="Copied"
                                    size="sm"
                                    onError={setError}
                                  />
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-muted">
                                Routes links &amp; HTTPS
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                      <p className="text-[11px] text-muted">
                        Tip: If you use Cloudflare DNS, set the CNAME proxy to{" "}
                        <span className="font-medium text-fg-secondary">
                          DNS only (grey cloud)
                        </span>{" "}
                        so automatic HTTPS verifies smoothly.
                      </p>
                    </div>

                    <p className="text-[11px] text-muted">
                      <span className="font-semibold text-fg">Step 3:</span>{" "}
                      Click{" "}
                      <span className="font-medium text-fg-secondary">
                        Verify &amp; Activate
                      </span>{" "}
                      above. DNS changes usually take 1–5 minutes to show up,
                      and HTTPS is provisioned automatically.
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmModal
        isOpen={Boolean(pendingDeleteDomain)}
        onClose={() => {
          if (!busyKey) setPendingDeleteDomain(null);
        }}
        eyebrow="Remove custom web address"
        title={
          pendingDeleteDomain
            ? `Remove ${pendingDeleteDomain.hostname}?`
            : "Remove custom web address?"
        }
        description="Client links and branded portal pages using this custom web address will stop working right away."
        confirmLabel="Remove address"
        loading={Boolean(
          pendingDeleteDomain && busyKey === `delete-${pendingDeleteDomain.id}`,
        )}
        loadingLabel="Removing..."
        onConfirm={async () => {
          if (!pendingDeleteDomain) return;
          const target = pendingDeleteDomain;
          await handleDelete(target);
          setPendingDeleteDomain(null);
        }}
      />
    </div>
  );
}
