"use client";

import { useEffect, useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Checkbox,
  ConfirmModal,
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
            <p className="flex items-center gap-1.5 text-xs font-semibold text-accent">
              <span>Custom Storage (S3 / Cloudflare R2)</span>
              <HelpTip
                label="About Custom Storage"
                text="Store encrypted file chunks in your own S3-compatible or Cloudflare R2 bucket while keeping automatic expiration and deletion active."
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
              : "Using Gateward default object storage."}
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
