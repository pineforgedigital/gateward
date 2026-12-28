"use client";

import { useEffect, useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Checkbox,
  ConfirmModal,
  CopyButton,
  HelpTip,
  Input,
} from "@/components/ui";

interface StoredOrgStorageSummary {
  organizationId: string;
  endpoint: string;
  region: string;
  bucket: string;
  forcePathStyle: boolean;
  accessKeyIdPreview: string;
  enabled: boolean;
  verifiedAt: string | null;
  updatedAt: string;
}

export function OrgStoragePanel({
  organizationId,
  canEdit,
}: {
  organizationId: string;
  canEdit: boolean;
}) {
  const [config, setConfig] = useState<StoredOrgStorageSummary | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [endpoint, setEndpoint] = useState("");
  const [region, setRegion] = useState("us-east-1");
  const [bucket, setBucket] = useState("");
  const [forcePathStyle, setForcePathStyle] = useState(true);
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState<"save" | "test" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch(`/api/orgs/${organizationId}/storage`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          config: StoredOrgStorageSummary | null;
        };
        if (!active) return;
        const cfg = data.config;
        setConfig(cfg);
        if (cfg) {
          setEndpoint(cfg.endpoint);
          setRegion(cfg.region);
          setBucket(cfg.bucket);
          setForcePathStyle(cfg.forcePathStyle);
          setEnabled(cfg.enabled);
        }
        setLoadFailed(false);
      } catch {
        if (!active) return;
        setLoadFailed(true);
        setError("Unable to load Custom Storage settings right now. Reload before saving.");
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [organizationId]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || busy) return;
    setBusy("save");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/orgs/${organizationId}/storage`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: endpoint.trim(),
          region: region.trim(),
          bucket: bucket.trim(),
          force_path_style: forcePathStyle,
          access_key_id: accessKeyId.trim(),
          secret_access_key: secretAccessKey.trim(),
          enabled,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        config?: StoredOrgStorageSummary;
      } | null;
      if (!res.ok || !data?.config) {
        throw new Error(data?.error ?? "Failed to save Custom Storage config.");
      }
      setConfig(data.config);
      setAccessKeyId("");
      setSecretAccessKey("");
      setNotice(
        "Custom Storage S3/R2 configuration encrypted and saved. Run Test Connection to verify bucket access.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save Custom Storage.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleTest() {
    if (!canEdit || busy) return;
    setBusy("test");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/orgs/${organizationId}/storage/test`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        ok?: boolean;
        verified_at?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error ?? "Custom Storage bucket connectivity test failed.");
      }
      setConfig((prev) =>
        prev
          ? {
              ...prev,
              verifiedAt: data.verified_at ?? new Date().toISOString(),
            }
          : prev,
      );
      setNotice(
        "Custom Storage bucket connection verified.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Custom Storage connection test failed.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete() {
    if (!canEdit || busy) return;
    setBusy("delete");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/orgs/${organizationId}/storage`, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to remove Custom Storage config.");
      }
      setConfig(null);
      setEndpoint("");
      setRegion("us-east-1");
      setBucket("");
      setNotice("Custom Storage configuration deleted.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete Custom Storage.",
      );
    } finally {
      setBusy(null);
    }
  }

  if (!loaded && !canEdit) {
    return null;
  }

  if (!loaded) {
    return (
      <div
        className="space-y-3 rounded-md border border-border bg-canvas p-4"
        aria-busy="true"
      >
        <span className="sr-only">Loading Custom Storage settings...</span>
        <div className="gw-skeleton h-4 w-48" />
        <div className="gw-skeleton h-20 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-md border border-border bg-canvas p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-fg">
              <span>Custom Storage (Optional — for IT teams)</span>
              <HelpTip
                title="Custom Storage"
                label="About Custom Storage"
                text="By default, Gateward stores encrypted files for you. IT teams can optionally connect their own AWS S3 or Cloudflare R2 bucket so encrypted files stay inside their own cloud account."
              />
            </p>
            {config && (
              <Badge variant={config.verifiedAt ? "accent" : "warning"} size="sm">
                {config.verifiedAt ? "Verified" : "Unverified"}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted">
            {config
              ? `Configured: ${config.bucket} @ ${config.endpoint} (${config.accessKeyIdPreview}) · ${
                  config.enabled ? "Enabled" : "Disabled"
                }`
              : "Using Gateward's built-in encrypted storage by default."}
          </p>
        </div>
        {canEdit && config && (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => void handleTest()}
            >
              {busy === "test" ? "Testing..." : "Test Connection"}
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={busy !== null}
              onClick={() => setConfirmDeleteOpen(true)}
            >
              {busy === "delete" ? "Removing..." : "Remove"}
            </Button>
          </div>
        )}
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
        <details className="rounded-lg border border-border bg-surface p-3.5 text-xs">
          <summary className="cursor-pointer font-semibold text-fg">
            Setup guide (4 steps for IT)
          </summary>
          <ol className="mt-2.5 list-decimal space-y-2 pl-4 text-muted">
            <li>
              Create a <span className="font-medium text-fg-secondary">private</span>{" "}
              AWS S3 or Cloudflare R2 bucket with public access disabled.
            </li>
            <li className="space-y-1.5">
              <span>Allow direct browser uploads by adding this CORS rule on your bucket:</span>
              <div className="flex items-start justify-between gap-2 rounded-md border border-border bg-canvas p-2">
                <pre className="overflow-x-auto font-mono text-[11px] text-fg">
{`[{"AllowedOrigins":["https://gateward.dev"],"AllowedMethods":["PUT","GET","HEAD"],"AllowedHeaders":["*"]}]`}
                </pre>
                <CopyButton
                  value='[{"AllowedOrigins":["https://gateward.dev"],"AllowedMethods":["PUT","GET","HEAD"],"AllowedHeaders":["*"]}]'
                  label="Copy"
                  copiedLabel="Copied"
                  size="sm"
                />
              </div>
            </li>
            <li>Paste your bucket endpoint, region, bucket name, and read/write API keys below, then click <span className="font-medium text-fg-secondary">Save</span>.</li>
            <li>Click <span className="font-medium text-fg-secondary">Test Connection</span> to verify uploads and automatic deletion work.</li>
          </ol>
        </details>
      )}

      {canEdit && (
        <form onSubmit={handleSave} className="grid gap-3 sm:grid-cols-3">
          <Input
            label="Endpoint URL"
            type="url"
            required
            monospace
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://<account>.r2.cloudflarestorage.com"
            className="py-1.5 text-xs"
          />
          <Input
            label="Region"
            type="text"
            required
            monospace
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            placeholder="auto or us-east-1"
            className="py-1.5 text-xs"
          />
          <Input
            label="Bucket"
            type="text"
            required
            monospace
            value={bucket}
            onChange={(e) => setBucket(e.target.value)}
            placeholder="org-ephemeral-drops"
            className="py-1.5 text-xs"
          />
          <Input
            label="Access Key ID"
            type="text"
            required
            monospace
            value={accessKeyId}
            onChange={(e) => setAccessKeyId(e.target.value)}
            placeholder="AKIA..."
            className="py-1.5 text-xs"
          />
          <Input
            label="Secret Access Key"
            type="password"
            required
            monospace
            value={secretAccessKey}
            onChange={(e) => setSecretAccessKey(e.target.value)}
            placeholder="Encrypted at rest"
            className="py-1.5 text-xs"
          />
          <div className="flex flex-col justify-end gap-2.5">
            <div className="flex items-center gap-4">
              <Checkbox
                label="Path-style"
                checked={forcePathStyle}
                onChange={(e) => setForcePathStyle(e.target.checked)}
              />
              <Checkbox
                label="Enabled"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={busy === "save"}
              disabled={busy !== null || loadFailed}
            >
              {busy === "save" ? "Encrypting & Saving..." : "Save Custom Storage"}
            </Button>
          </div>
        </form>
      )}

      <ConfirmModal
        isOpen={confirmDeleteOpen}
        onClose={() => {
          if (busy !== "delete") setConfirmDeleteOpen(false);
        }}
        eyebrow="Remove Custom Storage"
        title="Switch back to Gateward default storage?"
        description="Removes encrypted S3/R2 bucket credentials for new transfers. Existing transfers continue to expire normally."
        confirmLabel="Remove Custom Storage"
        loading={busy === "delete"}
        loadingLabel="Removing..."
        onConfirm={async () => {
          await handleDelete();
          setConfirmDeleteOpen(false);
        }}
      />
    </div>
  );
}
