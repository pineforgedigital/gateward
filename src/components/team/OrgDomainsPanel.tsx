"use client";

import { useEffect, useState } from "react";
import {
  AlertBanner,
  Button,
  ConfirmModal,
  CopyButton,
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
}

export function OrgDomainsPanel({
  organizationId,
  canEdit,
}: {
  organizationId: string;
  canEdit: boolean;
}) {
  const [domains, setDomains] = useState<OrgCustomDomainItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [hostnameInput, setHostnameInput] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pendingDeleteDomain, setPendingDeleteDomain] =
    useState<OrgCustomDomainItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch(`/api/orgs/${organizationId}/domains`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as { domains?: OrgCustomDomainItem[] };
        if (!active) return;
        setDomains(data.domains ?? []);
        setLoadFailed(false);
      } catch {
        if (!active) return;
        setLoadFailed(true);
        setError("Unable to load custom domains right now. Reload before making changes.");
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [organizationId]);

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
      } | null;
      if (!res.ok || !data?.domain) {
        throw new Error(data?.error ?? "Failed to register custom domain.");
      }
      setDomains((prev) => [data.domain!, ...prev]);
      setHostnameInput("");
      setNotice(
        `Added ${data.domain.hostname}. Publish the TXT record below and click Verify DNS.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add domain.");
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
        throw new Error(data?.error ?? "DNS TXT verification failed.");
      }
      setDomains((prev) =>
        prev.map((d) => (d.id === domain.id ? data.domain! : d)),
      );
      setNotice(
        `Verified ${data.domain.hostname} for isolated tenant routing.`,
      );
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
        throw new Error(data?.error ?? "Failed to remove custom domain.");
      }
      setDomains((prev) => prev.filter((d) => d.id !== domain.id));
      setNotice(`Removed ${domain.hostname}.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to remove domain.",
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
        className="space-y-3 rounded-lg border border-warm-border bg-warm-canvas p-4"
        aria-busy="true"
      >
        <span className="sr-only">Loading custom domains...</span>
        <div className="gw-skeleton h-4 w-44" />
        <div className="gw-skeleton h-12 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-lg border border-warm-border bg-warm-canvas p-4">
      <div className="space-y-1">
        <p className="text-xs font-semibold text-accent">
          Custom domains (isolated client portals)
        </p>
        <p className="text-xs text-muted">
          Bind a verified custom hostname (e.g. vault.yourcompany.com) to
          isolate public File Request portals strictly to this organization.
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
            placeholder="vault.acmecpa.com"
            aria-label="Custom domain hostname"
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
            {busyKey === "add" ? "Adding..." : "Add Domain"}
          </Button>
        </form>
      )}

      {domains.length > 0 && (
        <ul className="space-y-2 text-xs">
          {domains.map((domain) => (
            <li
              key={domain.id}
              className="space-y-2 rounded-lg border border-border bg-surface p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-fg">
                    {domain.hostname}
                  </span>
                  <StatusBadge
                    status={
                      domain.status === "verified" ? "verified" : "pending"
                    }
                    label={domain.status}
                  />
                </div>
                {canEdit && (
                  <div className="flex items-center gap-2">
                    {domain.status === "pending" && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busyKey !== null}
                        onClick={() => void handleVerify(domain)}
                      >
                        {busyKey === `verify-${domain.id}`
                          ? "Checking DNS..."
                          : "Verify DNS"}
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
              {domain.status === "pending" && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warm-border bg-warm-canvas px-3 py-2">
                  <p className="font-mono text-[11px] text-muted break-all">
                    TXT Record: {domain.txtRecordName} ={" "}
                    {domain.verificationToken}
                  </p>
                  <CopyButton
                    value={domain.verificationToken}
                    label="Copy TXT Token"
                    copiedLabel="Copied"
                    size="sm"
                    onError={setError}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmModal
        isOpen={Boolean(pendingDeleteDomain)}
        onClose={() => {
          if (!busyKey) setPendingDeleteDomain(null);
        }}
        eyebrow="Remove custom domain"
        title={
          pendingDeleteDomain
            ? `Remove ${pendingDeleteDomain.hostname}?`
            : "Remove custom domain?"
        }
        description="Requests and branded portal links on this custom hostname will stop resolving immediately."
        confirmLabel="Remove domain"
        loading={Boolean(
          pendingDeleteDomain && busyKey === `delete-${pendingDeleteDomain.id}`,
        )}
        loadingLabel="Removing domain..."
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
