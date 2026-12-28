"use client";

import { useEffect, useState } from "react";
import { AlertBanner, Button, Checkbox, HelpTip, Input } from "@/components/ui";
import type { OrgSecurityPolicy } from "@/lib/orgs/policies";

export function OrgPolicyPanel({
  organizationId,
  canEdit,
}: {
  organizationId: string;
  canEdit: boolean;
}) {
  const [policy, setPolicy] = useState<OrgSecurityPolicy | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [requirePin, setRequirePin] = useState(false);
  const [requireSplitKeyEmail, setRequireSplitKeyEmail] = useState(false);
  const [forceBurnAfterView, setForceBurnAfterView] = useState(false);
  const [enforceWatermarkPreview, setEnforceWatermarkPreview] = useState(false);
  const [requireMemberMfa, setRequireMemberMfa] = useState(false);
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
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as { policy: OrgSecurityPolicy };
        if (!active) return;
        setPolicy(data.policy);
        setRequirePin(data.policy.requirePin);
        setRequireSplitKeyEmail(data.policy.requireSplitKeyEmail);
        setForceBurnAfterView(data.policy.forceBurnAfterView);
        setEnforceWatermarkPreview(Boolean(data.policy.enforceWatermarkPreview));
        setRequireMemberMfa(Boolean(data.policy.requireMemberMfa));
        setMaxTtlHours(
          data.policy.maxTtlSeconds !== null
            ? String(Math.round(data.policy.maxTtlSeconds / 3600))
            : "",
        );
        setDomainsInput(data.policy.allowedRecipientDomains.join(", "));
        setLoadFailed(false);
      } catch {
        if (!active) return;
        setLoadFailed(true);
        setError(
          "Unable to load existing organization security policy. Reload before saving to avoid overwriting team rules.",
        );
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [organizationId]);

  async function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || !loaded || loadFailed) return;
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
          enforce_watermark_preview: enforceWatermarkPreview,
          require_member_mfa: requireMemberMfa,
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
      setSavedNotice(
        "Organization security policy saved and governance-logged.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update security policy.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (!loaded) {
    return (
      <div
        className="space-y-3 rounded-md border border-border bg-canvas p-4"
        aria-busy="true"
      >
        <span className="sr-only">Loading security policy...</span>
        <div className="gw-skeleton h-4 w-48" />
        <div className="gw-skeleton h-20 w-full" />
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSavePolicy}
      className="space-y-4 rounded-md border border-border bg-canvas p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-fg">
          Organization security rules
        </p>
        {policy?.updatedAt && (
          <span className="font-mono text-[11px] text-muted">
            Updated {new Date(policy.updatedAt).toLocaleString()}
          </span>
        )}
      </div>

      {error && (
        <AlertBanner variant="danger" onDismiss={() => setError(null)}>
          {error}
        </AlertBanner>
      )}
      {savedNotice && (
        <AlertBanner variant="success" onDismiss={() => setSavedNotice(null)}>
          {savedNotice}
        </AlertBanner>
      )}

      <div className="flex flex-wrap gap-5">
        <div className="flex items-center gap-1.5">
          <Checkbox
            label="Require passcode lock"
            disabled={!canEdit}
            checked={requirePin}
            onChange={(e) => setRequirePin(e.target.checked)}
          />
          <HelpTip
            title="Require passcode lock"
            label="About requiring passcode lock"
            text="Requires teammates to set a separate passcode on every outgoing link and Client Room."
          />
        </div>
        <div className="flex items-center gap-1.5">
          <Checkbox
            label="Require email verification"
            disabled={!canEdit}
            checked={requireSplitKeyEmail}
            onChange={(e) => setRequireSplitKeyEmail(e.target.checked)}
          />
          <HelpTip
            title="Require email verification"
            label="About requiring email verification"
            text="Requires recipients to confirm a 6-digit code sent to their email before they can open shared files."
          />
        </div>
        <div className="flex items-center gap-1.5">
          <Checkbox
            label="Force Delete after viewing"
            disabled={!canEdit}
            checked={forceBurnAfterView}
            onChange={(e) => setForceBurnAfterView(e.target.checked)}
          />
          <HelpTip
            title="Force Delete after viewing"
            label="About forcing Delete after viewing"
            text="Automatically makes every new team link permanently delete right after the first view."
          />
        </div>
        <div className="flex items-center gap-1.5">
          <Checkbox
            label="Enforce watermarked previews"
            disabled={!canEdit}
            checked={enforceWatermarkPreview}
            onChange={(e) => setEnforceWatermarkPreview(e.target.checked)}
          />
          <HelpTip
            title="Enforce watermarked previews"
            label="About enforcing watermarked previews"
            text="Adds a light viewer watermark across every in-browser preview created by your team."
          />
        </div>
        <div className="flex items-center gap-1.5">
          <Checkbox
            label="Require member MFA"
            disabled={!canEdit}
            checked={requireMemberMfa}
            onChange={(e) => setRequireMemberMfa(e.target.checked)}
          />
          <HelpTip
            title="Require team MFA"
            label="About requiring member MFA"
            text="Requires teammates to turn on a Passkey or authenticator app before opening team transfers, File Requests, Client Rooms, or settings."
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Max Link Lifetime (Hours, blank = no org cap)"
          type="number"
          min={1}
          max={720}
          disabled={!canEdit}
          value={maxTtlHours}
          onChange={(e) => setMaxTtlHours(e.target.value)}
          placeholder="e.g. 24"
          className="py-1.5 text-xs"
        />
        <Input
          label="Allowed Recipient Domains (comma-separated)"
          type="text"
          monospace
          disabled={!canEdit}
          value={domainsInput}
          onChange={(e) => setDomainsInput(e.target.value)}
          placeholder="acme.com, partner.org"
          className="py-1.5 text-xs"
        />
      </div>

      {canEdit && (
        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={saving}
            disabled={loadFailed}
          >
            {saving ? "Saving Policy..." : "Save Security Policy"}
          </Button>
        </div>
      )}
    </form>
  );
}
