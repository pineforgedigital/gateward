"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { API_KEY_SCOPES, type ApiKeyScope } from "@/lib/auth/api-keys";
import { WEBHOOK_EVENTS, type WebhookEventType } from "@/lib/webhooks/validation";

interface OrganizationOption {
  id: string;
  name: string;
}

interface ApiKeyItem {
  id: string;
  organizationId: string | null;
  organizationName: string | null;
  name: string;
  keyPrefix: string;
  scopes: ApiKeyScope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface WebhookItem {
  id: string;
  organizationId: string | null;
  organizationName: string | null;
  url: string;
  events: WebhookEventType[];
  active: boolean;
  createdAt: string;
  disabledAt: string | null;
}

interface DeliveryItem {
  id: string;
  eventType: string;
  status: string;
  attemptCount: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export function DeveloperConsole({
  organizations,
}: {
  organizations: readonly OrganizationOption[];
}) {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // API key creation state
  const [keyName, setKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<ApiKeyScope[]>([
    "transfers:write",
    "transfers:read",
  ]);
  const [keyOrgId, setKeyOrgId] = useState<string>("");
  const [keyExpiryDays, setKeyExpiryDays] = useState<string>("90");
  const [creatingKey, setCreatingKey] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);

  // Webhook creation state
  const [webhookUrl, setWebhookUrl] = useState("");
  const [selectedEvents, setSelectedEvents] = useState<WebhookEventType[]>([
    "transfer.created",
    "transfer.revealed",
    "transfer.burned",
  ]);
  const [webhookOrgId, setWebhookOrgId] = useState<string>("");
  const [creatingWebhook, setCreatingWebhook] = useState(false);
  const [newSigningSecret, setNewSigningSecret] = useState<string | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);

  const [expandedWebhookId, setExpandedWebhookId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);

  const clipboardClearTimerRef = useRef<number | null>(null);

  const loadDeveloperData = useCallback(async () => {
    try {
      const [keysRes, hooksRes] = await Promise.all([
        fetch("/api/developer/keys"),
        fetch("/api/developer/webhooks"),
      ]);
      if (!keysRes.ok || !hooksRes.ok) {
        throw new Error("Failed to load developer platform settings.");
      }
      const keysData = (await keysRes.json()) as { keys: ApiKeyItem[] };
      const hooksData = (await hooksRes.json()) as { webhooks: WebhookItem[] };
      setKeys(keysData.keys);
      setWebhooks(hooksData.webhooks);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load developer data.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [keysRes, hooksRes] = await Promise.all([
          fetch("/api/developer/keys"),
          fetch("/api/developer/webhooks"),
        ]);
        if (!keysRes.ok || !hooksRes.ok) {
          throw new Error("Failed to load developer platform settings.");
        }
        const keysData = (await keysRes.json()) as { keys: ApiKeyItem[] };
        const hooksData = (await hooksRes.json()) as { webhooks: WebhookItem[] };
        if (!active) return;
        setKeys(keysData.keys);
        setWebhooks(hooksData.webhooks);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Failed to load developer data.",
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
      if (clipboardClearTimerRef.current !== null) {
        window.clearTimeout(clipboardClearTimerRef.current);
      }
    };
  }, []);

  function copyWithAutoClear(value: string, onMarkCopied: (v: boolean) => void) {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(value);
    onMarkCopied(true);
    if (clipboardClearTimerRef.current !== null) {
      window.clearTimeout(clipboardClearTimerRef.current);
    }
    clipboardClearTimerRef.current = window.setTimeout(() => {
      void navigator.clipboard?.writeText("").catch(() => undefined);
      onMarkCopied(false);
    }, 30_000);
  }

  function toggleScope(scope: ApiKeyScope) {
    setSelectedScopes((prev) =>
      prev.includes(scope)
        ? prev.filter((item) => item !== scope)
        : [...prev, scope],
    );
  }

  function toggleEvent(eventType: WebhookEventType) {
    setSelectedEvents((prev) =>
      prev.includes(eventType)
        ? prev.filter((item) => item !== eventType)
        : [...prev, eventType],
    );
  }

  async function handleCreateApiKey(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreatingKey(true);
    setNewToken(null);
    try {
      const parsedDays =
        keyExpiryDays.trim().length > 0
          ? Number.parseInt(keyExpiryDays.trim(), 10)
          : null;
      const res = await fetch("/api/developer/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: keyName.trim(),
          scopes: selectedScopes,
          organization_id: keyOrgId || null,
          expires_in_days: Number.isNaN(parsedDays) ? null : parsedDays,
        }),
      });
      const json = (await res.json()) as { error?: string; token?: string };
      if (!res.ok) {
        throw new Error(json.error ?? "Failed to create API key.");
      }
      setNewToken(json.token ?? null);
      setKeyName("");
      await loadDeveloperData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create key.");
    } finally {
      setCreatingKey(false);
    }
  }

  async function handleRevokeKey(keyId: string) {
    setError(null);
    const res = await fetch(`/api/developer/keys/${keyId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      setError("Failed to revoke API key.");
      return;
    }
    await loadDeveloperData();
  }

  async function handleCreateWebhook(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreatingWebhook(true);
    setNewSigningSecret(null);
    try {
      const res = await fetch("/api/developer/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: webhookUrl.trim(),
          events: selectedEvents,
          organization_id: webhookOrgId || null,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        signing_secret?: string;
      };
      if (!res.ok) {
        throw new Error(json.error ?? "Failed to register webhook.");
      }
      setNewSigningSecret(json.signing_secret ?? null);
      setWebhookUrl("");
      await loadDeveloperData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to register webhook.",
      );
    } finally {
      setCreatingWebhook(false);
    }
  }

  async function handleDeleteWebhook(webhookId: string) {
    setError(null);
    const res = await fetch(`/api/developer/webhooks/${webhookId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      setError("Failed to delete webhook.");
      return;
    }
    if (expandedWebhookId === webhookId) {
      setExpandedWebhookId(null);
      setDeliveries([]);
    }
    await loadDeveloperData();
  }

  async function handleToggleDeliveries(webhookId: string) {
    if (expandedWebhookId === webhookId) {
      setExpandedWebhookId(null);
      setDeliveries([]);
      return;
    }
    setExpandedWebhookId(webhookId);
    setLoadingDeliveries(true);
    try {
      const res = await fetch(`/api/developer/webhooks/${webhookId}/deliveries`);
      if (res.ok) {
        const json = (await res.json()) as { deliveries: DeliveryItem[] };
        setDeliveries(json.deliveries);
      }
    } finally {
      setLoadingDeliveries(false);
    }
  }

  return (
    <div className="space-y-8">
      {error && (
        <div className="rounded-md border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      )}

      {/* Scoped API Keys */}
      <section className="space-y-4 rounded-lg border border-border bg-surface p-6">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">
            Scoped API Keys
          </h2>
          <p className="text-xs text-zinc-400">
            Only SHA-256 key digests are stored on the server. Full{" "}
            <code>gw_live_...</code> bearer tokens appear once at creation.
          </p>
        </div>

        {newToken && (
          <div className="space-y-2 rounded-md border border-accent/40 bg-accent/10 p-4">
            <p className="font-mono text-xs text-accent">
              Copy this API key now — it will never be shown again:
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <code className="break-all font-mono text-xs text-zinc-100">
                {newToken}
              </code>
              <button
                type="button"
                onClick={() => copyWithAutoClear(newToken, setTokenCopied)}
                className="rounded border border-accent/50 bg-elevated px-3 py-1.5 font-mono text-xs text-accent hover:bg-accent/20"
              >
                {tokenCopied ? "Copied (auto-clears in 30s)" : "Copy Token"}
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleCreateApiKey} className="space-y-4 border-t border-border pt-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="space-y-1 text-xs text-zinc-300">
              <span>Key Label</span>
              <input
                type="text"
                required
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="CI Release Bot"
                className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-sm text-zinc-100"
              />
            </label>
            <label className="space-y-1 text-xs text-zinc-300">
              <span>Expires (Days, optional)</span>
              <input
                type="number"
                min={1}
                max={365}
                value={keyExpiryDays}
                onChange={(e) => setKeyExpiryDays(e.target.value)}
                className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-sm text-zinc-100"
              />
            </label>
            <label className="space-y-1 text-xs text-zinc-300">
              <span>Organization Scope</span>
              <select
                value={keyOrgId}
                onChange={(e) => setKeyOrgId(e.target.value)}
                className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-sm text-zinc-100"
              >
                <option value="">Personal Account</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-3">
            {API_KEY_SCOPES.map((scope) => (
              <label
                key={scope}
                className="inline-flex items-center gap-2 rounded border border-border bg-elevated px-2.5 py-1.5 font-mono text-xs text-zinc-200"
              >
                <input
                  type="checkbox"
                  checked={selectedScopes.includes(scope)}
                  onChange={() => toggleScope(scope)}
                />
                <span>{scope}</span>
              </label>
            ))}
          </div>

          <button
            type="submit"
            disabled={creatingKey || selectedScopes.length === 0 || !keyName.trim()}
            className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {creatingKey ? "Generating Key..." : "Generate API Key"}
          </button>
        </form>

        <div className="space-y-2 border-t border-border pt-4">
          {loading ? (
            <p className="text-xs text-muted">Loading API keys...</p>
          ) : keys.length === 0 ? (
            <p className="text-xs text-muted">No API keys created yet.</p>
          ) : (
            keys.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-elevated px-4 py-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-zinc-100">
                      {item.name}
                    </span>
                    <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">
                      {item.keyPrefix}...
                    </code>
                    {item.revokedAt && (
                      <span className="rounded border border-red-500/40 bg-red-950/30 px-1.5 py-0.5 font-mono text-[10px] text-red-300">
                        REVOKED
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[11px] text-muted">
                    Scopes: {item.scopes.join(", ")}
                  </p>
                </div>
                {!item.revokedAt && (
                  <button
                    type="button"
                    onClick={() => void handleRevokeKey(item.id)}
                    className="rounded border border-red-500/40 px-3 py-1 font-mono text-xs text-red-300 hover:bg-red-950/40"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {/* Signed Webhooks */}
      <section className="space-y-4 rounded-lg border border-border bg-surface p-6">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">
            HMAC-Signed Webhooks
          </h2>
          <p className="text-xs text-zinc-400">
            Deliveries contain metadata UUIDs and lifecycle states only (never
            filenames, labels, keys, or IPs) signed via{" "}
            <code>X-Gateward-Signature</code>.
          </p>
        </div>

        {newSigningSecret && (
          <div className="space-y-2 rounded-md border border-accent/40 bg-accent/10 p-4">
            <p className="font-mono text-xs text-accent">
              Copy this webhook signing secret now — it will never be displayed again:
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <code className="break-all font-mono text-xs text-zinc-100">
                {newSigningSecret}
              </code>
              <button
                type="button"
                onClick={() =>
                  copyWithAutoClear(newSigningSecret, setSecretCopied)
                }
                className="rounded border border-accent/50 bg-elevated px-3 py-1.5 font-mono text-xs text-accent hover:bg-accent/20"
              >
                {secretCopied ? "Copied (auto-clears in 30s)" : "Copy Secret"}
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleCreateWebhook} className="space-y-4 border-t border-border pt-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1 text-xs text-zinc-300">
              <span>HTTPS Endpoint URL</span>
              <input
                type="url"
                required
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://hooks.example.com/gateward"
                className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-sm text-zinc-100"
              />
            </label>
            <label className="space-y-1 text-xs text-zinc-300">
              <span>Organization Scope</span>
              <select
                value={webhookOrgId}
                onChange={(e) => setWebhookOrgId(e.target.value)}
                className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-sm text-zinc-100"
              >
                <option value="">Personal Account</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            {WEBHOOK_EVENTS.map((ev) => (
              <label
                key={ev}
                className="inline-flex items-center gap-2 rounded border border-border bg-elevated px-2.5 py-1.5 font-mono text-xs text-zinc-200"
              >
                <input
                  type="checkbox"
                  checked={selectedEvents.includes(ev)}
                  onChange={() => toggleEvent(ev)}
                />
                <span>{ev}</span>
              </label>
            ))}
          </div>

          <button
            type="submit"
            disabled={
              creatingWebhook ||
              selectedEvents.length === 0 ||
              !webhookUrl.trim()
            }
            className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {creatingWebhook ? "Registering Webhook..." : "Register Webhook"}
          </button>
        </form>

        <div className="space-y-3 border-t border-border pt-4">
          {loading ? (
            <p className="text-xs text-muted">Loading webhooks...</p>
          ) : webhooks.length === 0 ? (
            <p className="text-xs text-muted">No webhooks registered yet.</p>
          ) : (
            webhooks.map((hook) => (
              <div
                key={hook.id}
                className="space-y-3 rounded-md border border-border bg-elevated p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-mono text-xs text-zinc-100">{hook.url}</p>
                    <p className="font-mono text-[11px] text-muted">
                      Events: {hook.events.join(", ")}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleDeliveries(hook.id)}
                      className="rounded border border-border px-3 py-1 font-mono text-xs text-zinc-200 hover:border-accent/60 hover:text-accent"
                    >
                      {expandedWebhookId === hook.id
                        ? "Hide Deliveries"
                        : "Deliveries"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteWebhook(hook.id)}
                      className="rounded border border-red-500/40 px-3 py-1 font-mono text-xs text-red-300 hover:bg-red-950/40"
                    >
                      Delete
                    </button>
                  </div>
                </div>

                {expandedWebhookId === hook.id && (
                  <div className="border-t border-border pt-3">
                    {loadingDeliveries ? (
                      <p className="text-xs text-muted">Loading deliveries...</p>
                    ) : deliveries.length === 0 ? (
                      <p className="text-xs text-muted">
                        No webhook deliveries recorded yet.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {deliveries.map((del) => (
                          <div
                            key={del.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded bg-canvas px-3 py-1.5 font-mono text-[11px]"
                          >
                            <span className="text-zinc-200">
                              {del.eventType}
                            </span>
                            <span className="text-muted">
                              {del.status} (attempts: {del.attemptCount}
                              {del.lastStatusCode
                                ? `, HTTP ${del.lastStatusCode}`
                                : ""}
                              )
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
