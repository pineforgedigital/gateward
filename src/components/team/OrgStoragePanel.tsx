"use client";

import { useEffect, useState } from "react";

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
      setNotice("BYOS bucket connection verified (HeadBucket + ListObjects).");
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
    <div className="space-y-3 rounded-md border border-border bg-canvas/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] text-accent uppercase">
            BYOS Object Storage (S3 / Cloudflare R2)
          </p>
          <p className="text-xs text-muted">
            {config
              ? `Configured: ${config.bucket} @ ${config.endpoint} (${config.accessKeyIdPreview}) · ${
                  config.enabled ? "Enabled" : "Disabled"
                }${config.verifiedAt ? " · Verified" : " · Unverified"}`
              : "Using Gateward default object storage."}
          </p>
        </div>
        {canEdit && config && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleTest()}
              className="rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-[11px] text-accent hover:bg-accent/20 disabled:opacity-40"
            >
              {busy === "test" ? "Testing..." : "Test Connection"}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleDelete()}
              className="rounded border border-danger/40 px-2.5 py-1 font-mono text-[11px] text-danger hover:bg-danger/15 disabled:opacity-40"
            >
              {busy === "delete" ? "Removing..." : "Remove"}
            </button>
          </div>
        )}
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
        <form onSubmit={handleSave} className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-[11px] text-zinc-300">
            <span className="font-mono uppercase text-muted">Endpoint URL</span>
            <input
              type="url"
              required
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder="https://<account>.r2.cloudflarestorage.com"
              className="w-full rounded border border-border bg-elevated px-2.5 py-1.5 font-mono text-xs text-zinc-100"
            />
          </label>
          <label className="space-y-1 text-[11px] text-zinc-300">
            <span className="font-mono uppercase text-muted">Region</span>
            <input
              type="text"
              required
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="auto or us-east-1"
              className="w-full rounded border border-border bg-elevated px-2.5 py-1.5 font-mono text-xs text-zinc-100"
            />
          </label>
          <label className="space-y-1 text-[11px] text-zinc-300">
            <span className="font-mono uppercase text-muted">Bucket</span>
            <input
              type="text"
              required
              value={bucket}
              onChange={(e) => setBucket(e.target.value)}
              placeholder="org-ephemeral-drops"
              className="w-full rounded border border-border bg-elevated px-2.5 py-1.5 font-mono text-xs text-zinc-100"
            />
          </label>
          <label className="space-y-1 text-[11px] text-zinc-300">
            <span className="font-mono uppercase text-muted">Access Key ID</span>
            <input
              type="text"
              required
              value={accessKeyId}
              onChange={(e) => setAccessKeyId(e.target.value)}
              placeholder="AKIA..."
              className="w-full rounded border border-border bg-elevated px-2.5 py-1.5 font-mono text-xs text-zinc-100"
            />
          </label>
          <label className="space-y-1 text-[11px] text-zinc-300">
            <span className="font-mono uppercase text-muted">
              Secret Access Key
            </span>
            <input
              type="password"
              required
              value={secretAccessKey}
              onChange={(e) => setSecretAccessKey(e.target.value)}
              placeholder="Encrypted at rest (AES-256-GCM)"
              className="w-full rounded border border-border bg-elevated px-2.5 py-1.5 font-mono text-xs text-zinc-100"
            />
          </label>
          <div className="flex flex-col justify-end gap-2">
            <div className="flex items-center gap-3 text-[11px] text-zinc-300">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={forcePathStyle}
                  onChange={(e) => setForcePathStyle(e.target.checked)}
                />
                Path-style
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                Enabled
              </label>
            </div>
            <button
              type="submit"
              disabled={busy !== null}
              className="rounded border border-accent/50 bg-accent/15 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-40"
            >
              {busy === "save" ? "Encrypting & Saving..." : "Save BYOS Storage"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
