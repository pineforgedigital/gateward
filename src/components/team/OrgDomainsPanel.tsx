"use client";

import { useEffect, useState } from "react";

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
  const [hostnameInput, setHostnameInput] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch(`/api/orgs/${organizationId}/domains`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { domains?: OrgCustomDomainItem[] };
        if (!active) return;
        setDomains(data.domains ?? []);
      } catch {
        // leave default state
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
      setNotice(`Verified ${data.domain.hostname} for isolated tenant routing.`);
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

  return (
    <div className="space-y-3 rounded-md border border-border bg-canvas/60 p-4">
      <div>
        <p className="font-mono text-[11px] text-accent uppercase">
          Multi-Tenant Custom Domains (Dropbox Isolation)
        </p>
        <p className="text-xs text-muted">
          Bind a verified custom hostname (e.g. vault.yourcompany.com) to isolate
          public dropbox portals strictly to this organization.
        </p>
      </div>

      {error && (
        <p className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-accent">
          {notice}
        </p>
      )}

      {canEdit && (
        <form onSubmit={handleAddDomain} className="flex flex-wrap gap-2">
          <input
            type="text"
            required
            value={hostnameInput}
            onChange={(e) => setHostnameInput(e.target.value)}
            placeholder="vault.acmecpa.com"
            className="min-w-56 flex-1 rounded border border-border bg-elevated px-2.5 py-1.5 font-mono text-xs text-zinc-100"
          />
          <button
            type="submit"
            disabled={busyKey !== null}
            className="rounded border border-accent/50 bg-accent/15 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-40"
          >
            {busyKey === "add" ? "Adding..." : "Add Domain"}
          </button>
        </form>
      )}

      {domains.length > 0 && (
        <ul className="space-y-2 text-xs">
          {domains.map((domain) => (
            <li
              key={domain.id}
              className="space-y-1.5 rounded border border-border bg-surface p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-medium text-zinc-100">
                    {domain.hostname}
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${
                      domain.status === "verified"
                        ? "border-accent/40 bg-accent/10 text-accent"
                        : "border-warning/40 bg-warning/10 text-warning"
                    }`}
                  >
                    {domain.status}
                  </span>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-2">
                    {domain.status === "pending" && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleVerify(domain)}
                        className="rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-[11px] text-accent hover:bg-accent/20 disabled:opacity-40"
                      >
                        {busyKey === `verify-${domain.id}`
                          ? "Checking DNS..."
                          : "Verify DNS"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleDelete(domain)}
                      className="rounded border border-danger/40 px-2.5 py-1 font-mono text-[11px] text-danger hover:bg-danger/15 disabled:opacity-40"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
              {domain.status === "pending" && (
                <p className="font-mono text-[11px] text-muted break-all">
                  TXT Record: {domain.txtRecordName} = {domain.verificationToken}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
