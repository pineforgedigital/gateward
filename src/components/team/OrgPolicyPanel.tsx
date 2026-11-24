"use client";

import { useEffect, useState } from "react";
import type { OrgSecurityPolicy } from "@/lib/orgs/policies";

export function OrgPolicyPanel({
  organizationId,
  canEdit,
}: {
  organizationId: string;
  canEdit: boolean;
}) {
  const [policy, setPolicy] = useState<OrgSecurityPolicy | null>(null);
  const [requirePin, setRequirePin] = useState(false);
  const [requireSplitKeyEmail, setRequireSplitKeyEmail] = useState(false);
  const [forceBurnAfterView, setForceBurnAfterView] = useState(false);
  const [maxTtlHours, setMaxTtlHours] = useState<string>("");
  const [domainsInput, setDomainsInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch(`/api/orgs/${organizationId}/policies`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { policy: OrgSecurityPolicy };
        if (!active) return;
        setPolicy(data.policy);
        setRequirePin(data.policy.requirePin);
        setRequireSplitKeyEmail(data.policy.requireSplitKeyEmail);
        setForceBurnAfterView(data.policy.forceBurnAfterView);
        setMaxTtlHours(
          data.policy.maxTtlSeconds !== null
            ? String(Math.round(data.policy.maxTtlSeconds / 3600))
            : "",
        );
        setDomainsInput(data.policy.allowedRecipientDomains.join(", "));
      } catch {
        // leave default state
      }
    })();
    return () => {
      active = false;
    };
  }, [organizationId]);

  async function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    setSavedNotice(null);

    try {
      const parsedHours = maxTtlHours.trim()
        ? Number.parseInt(maxTtlHours.trim(), 10)
        : null;
      const maxTtlSeconds =
        parsedHours !== null && !Number.isNaN(parsedHours)
          ? parsedHours * 3600
          : null;
      const allowedDomains = domainsInput
        .split(",")
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);

      const res = await fetch(`/api/orgs/${organizationId}/policies`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          require_pin: requirePin,
          require_split_key_email: requireSplitKeyEmail,
          force_burn_after_view: forceBurnAfterView,
          max_ttl_seconds: maxTtlSeconds,
          allowed_recipient_domains: allowedDomains,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        policy?: OrgSecurityPolicy;
      } | null;
      if (!res.ok || !json?.policy) {
        throw new Error(json?.error ?? "Failed to update security policy.");
      }
      setPolicy(json.policy);
      setSavedNotice("Organization security policy saved and governance-logged.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update security policy.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSavePolicy}
      className="space-y-3 rounded-md border border-border bg-canvas p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-xs tracking-wider text-zinc-200 uppercase">
          Org Security Policies
        </p>
        {policy?.updatedAt && (
          <span className="font-mono text-[11px] text-muted">
            Updated {new Date(policy.updatedAt).toLocaleString()}
          </span>
        )}
      </div>

      {error && (
        <p className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}
      {savedNotice && (
        <p className="rounded border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-accent">
          {savedNotice}
        </p>
      )}

      <div className="flex flex-wrap gap-3 text-xs text-zinc-200">
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            disabled={!canEdit}
            checked={requirePin}
            onChange={(e) => setRequirePin(e.target.checked)}
          />
          <span>Require 2FA PIN</span>
        </label>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            disabled={!canEdit}
            checked={requireSplitKeyEmail}
            onChange={(e) => setRequireSplitKeyEmail(e.target.checked)}
          />
          <span>Require Split-Key Email</span>
        </label>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            disabled={!canEdit}
            checked={forceBurnAfterView}
            onChange={(e) => setForceBurnAfterView(e.target.checked)}
          />
          <span>Force Burn After View</span>
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-zinc-300">
          <span>Max Transfer TTL (Hours, blank = no org cap)</span>
          <input
            type="number"
            min={1}
            max={168}
            disabled={!canEdit}
            value={maxTtlHours}
            onChange={(e) => setMaxTtlHours(e.target.value)}
            placeholder="e.g. 24"
            className="w-full rounded border border-border bg-surface px-3 py-1.5 text-xs text-zinc-100"
          />
        </label>
        <label className="space-y-1 text-xs text-zinc-300">
          <span>Allowed Recipient Domains (comma-separated)</span>
          <input
            type="text"
            disabled={!canEdit}
            value={domainsInput}
            onChange={(e) => setDomainsInput(e.target.value)}
            placeholder="acme.com, partner.org"
            className="w-full rounded border border-border bg-surface px-3 py-1.5 font-mono text-xs text-zinc-100"
          />
        </label>
      </div>

      {canEdit && (
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded border border-accent/50 bg-accent/15 px-3.5 py-1.5 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-40"
          >
            {saving ? "Saving Policy..." : "Save Security Policy"}
          </button>
        </div>
      )}
    </form>
  );
}
