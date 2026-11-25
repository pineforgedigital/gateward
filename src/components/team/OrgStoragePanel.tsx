"use client";

import { useEffect, useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Checkbox,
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
        if (!res.ok) return;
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
        throw new Error(data?.error ?? "Failed to save BYOS storage config.");
      }
      setConfig(data.config);
      setAccessKeyId("");
      setSecretAccessKey("");
      setNotice(
        "BYOS S3/R2 configuration encrypted with AES-256-GCM and saved. Run Test Connection to verify bucket access.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save BYOS storage.",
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
        throw new Error(data?.error ?? "BYOS bucket connectivity test failed.");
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
        "BYOS bucket connection verified (HeadBucket + ListObjects).",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "BYOS connection test failed.",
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
        throw new Error(data?.error ?? "Failed to remove BYOS storage config.");
      }
      setConfig(null);
      setEndpoint("");
      setRegion("us-east-1");
      setBucket("");
      setNotice("BYOS storage configuration deleted.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete BYOS storage.",
      );
    } finally {
      setBusy(null);
    }
  }

  if (!loaded && !canEdit) {
    return null;
  }

  return (
    <div className="space-y-4 rounded-md border border-border bg-canvas p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-xs tracking-wider text-accent uppercase">
              BYOS Object Storage (S3 / Cloudflare R2)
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
              onClick={() => void handleDelete()}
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
            placeholder="Encrypted at rest (AES-256-GCM)"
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
              disabled={busy !== null}
            >
              {busy === "save" ? "Encrypting & Saving..." : "Save BYOS Storage"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
