"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  CodeIcon,
  ConfirmModal,
  CopyButton,
  EmptyState,
  ExternalLinkIcon,
  Input,
  KeyIcon,
  Select,
  StatusBadge,
  Tabs,
  useToast,
  type TabItem,
} from "@/components/ui";
import { AutomationRecipesTab } from "@/components/developer/AutomationRecipesTab";
import {
  API_KEY_SCOPES,
  type ApiKeyScope,
} from "@/lib/auth/api-key-scopes";
import { AUTOMATION_RECIPES, type AutomationRecipe } from "@/lib/webhooks/recipes";
import { CHROME_WEB_STORE_EXTENSION_URL } from "@/lib/config/links";
import type { WebhookTestDeliveryResult } from "@/lib/webhooks/test-delivery";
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

interface WebhookTestResponse extends WebhookTestDeliveryResult {
  deliveryRecordId: string | null;
  createdAt: string;
  status: string;
}

const API_SCOPE_DESCRIPTIONS: Record<ApiKeyScope, string> = {
  "transfers:write": "Send & create transfers",
  "transfers:read": "Check transfer status",
  "dropboxes:manage": "Manage File Requests",
  "audit:read": "Read audit logs",
  "orgs:manage": "Manage team settings",
};

const WEBHOOK_EVENT_DESCRIPTIONS: Record<WebhookEventType, string> = {
  "transfer.created": "Transfer created",
  "transfer.revealed": "Transfer opened by recipient",
  "transfer.burned": "Transfer deleted",
  "transfer.pin_locked": "Transfer locked after failed passcodes",
  "dropbox.submission_received": "File Request upload received",
  "dropbox.slot_reviewed": "Checklist file approved or replacement requested",
  "org.member_revoked": "Team member removed",
  "room.created": "Client Room created",
  "room.item_added": "Note or file added to Client Room",
  "room.burned": "Client Room closed & deleted",
  "matter.created": "Client Folder created",
  "matter.burned": "Client Folder closed & deleted",
  "portal.updated": "Branded portal settings updated",
  "transfer.attested": "Recipient signed delivery confirmation",
  "reminder.sent": "Expiry or checklist reminder sent",
  "batch.created": "Bulk dispatch batch sent",
  "batch.revoked": "Bulk dispatch batch revoked",
  "compliance.pack_exported": "Auditor compliance pack exported",
};

const API_CURL_QUICK_TEST = `curl -s https://gateward.dev/api/transfers \\
  -H "Authorization: Bearer gw_live_your_key_here"`;

const CLI_SNIPPETS = [
  {
    title: "Configure endpoint and scoped API key",
    command: 'export GATEWARD_URL="https://gateward.dev"\nexport GATEWARD_API_KEY="gw_live_..."',
  },
  {
    title: "Encrypt locally and send a file or directory",
    command: "gateward send ./quarterly-audit.pdf --ttl 24h --burn-after-view",
  },
  {
    title: "Upload an encrypted file directly to an inbound File Request",
    command: "gateward dropbox upload <dropbox-id> ./tax-return.pdf",
  },
  {
    title: "Generate shell completions or verify receipts offline",
    command: "gateward completion bash > ~/.gateward-completion.sh\ngateward receipt verify ./gateward-receipt.json",
  },
] as const;

export function DeveloperConsole({
  organizations,
}: {
  organizations: readonly OrganizationOption[];
}) {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState("recipes");
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingRevokeKeyId, setPendingRevokeKeyId] = useState<string | null>(
    null,
  );
  const [pendingDeleteWebhookId, setPendingDeleteWebhookId] = useState<
    string | null
  >(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // API key creation state
  const [keyName, setKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<ApiKeyScope[]>([
    "transfers:write",
    "transfers:read",
  ]);
  const [keyOrgId, setKeyOrgId] = useState<string>("");
  const [keyExpiryDays, setKeyExpiryDays] = useState<string>("");
  const [creatingKey, setCreatingKey] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);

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

  const [expandedWebhookId, setExpandedWebhookId] = useState<string | null>(
    null,
  );
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [testingWebhookId, setTestingWebhookId] = useState<string | null>(null);
  const [testResultsByWebhookId, setTestResultsByWebhookId] = useState<
    Record<string, WebhookTestResponse>
  >({});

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
        const hooksData = (await hooksRes.json()) as {
          webhooks: WebhookItem[];
        };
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
    };
  }, []);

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
      setKeyExpiryDays("");
      toast.success("API key created", "Copy your bearer token before closing.");
      await loadDeveloperData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create key.");
    } finally {
      setCreatingKey(false);
    }
  }

  async function handleRevokeKey(keyId: string) {
    setError(null);
    try {
      const res = await fetch(`/api/developer/keys/${keyId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setError("Failed to revoke API key.");
        return;
      }
      toast.info("API key revoked", "Bearer token access was disabled immediately.");
      await loadDeveloperData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke API key.");
    }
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
      toast.success("Webhook registered", "Copy your signing secret below.");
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
    try {
      const res = await fetch(`/api/developer/webhooks/${webhookId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setError("Failed to delete webhook.");
        return;
      }
      toast.info("Webhook deleted", "Endpoint will no longer receive events.");
      if (expandedWebhookId === webhookId) {
        setExpandedWebhookId(null);
        setDeliveries([]);
      }
      await loadDeveloperData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete webhook.");
    }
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
      const res = await fetch(
        `/api/developer/webhooks/${webhookId}/deliveries`,
      );
      if (res.ok) {
        const json = (await res.json()) as { deliveries: DeliveryItem[] };
        setDeliveries(json.deliveries);
      }
    } catch {
      setDeliveries([]);
    } finally {
      setLoadingDeliveries(false);
    }
  }

  async function handleSendTestEvent(webhookId: string) {
    setError(null);
    setTestingWebhookId(webhookId);
    try {
      const res = await fetch(`/api/developer/webhooks/${webhookId}/test`, {
        method: "POST",
      });
      const json = (await res.json().catch(() => ({}))) as Partial<WebhookTestResponse> & {
        error?: string;
      };
      if (typeof json.delivered === "boolean" && json.payload && json.headers) {
        setTestResultsByWebhookId((prev) => ({
          ...prev,
          [webhookId]: json as WebhookTestResponse,
        }));
        if (json.delivered) {
          toast.success("Test event delivered", "Webhook endpoint returned HTTP 2xx.");
        } else {
          toast.warning("Test event failed", "Check the HTTP response details below.");
        }
      } else if (!res.ok) {
        throw new Error(json.error ?? "Failed to send test webhook event.");
      }
      if (expandedWebhookId === webhookId) {
        const delRes = await fetch(
          `/api/developer/webhooks/${webhookId}/deliveries`,
        );
        if (delRes.ok) {
          const delJson = (await delRes.json()) as { deliveries: DeliveryItem[] };
          setDeliveries(delJson.deliveries);
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to send test webhook event.",
      );
    } finally {
      setTestingWebhookId(null);
    }
  }

  function handleApplyRecipeEvents(recipe: AutomationRecipe) {
    const valid = recipe.recommendedEvents.filter((ev): ev is WebhookEventType =>
      (WEBHOOK_EVENTS as readonly string[]).includes(ev),
    );
    if (valid.length > 0) {
      setSelectedEvents(valid);
    }
    setActiveTab("webhooks");
  }

  const recipesTab: TabItem = {
    id: "recipes",
    label: "Automation Recipes",
    badge: (
      <Badge variant="neutral" size="sm">
        {AUTOMATION_RECIPES.length}
      </Badge>
    ),
    content: (
      <AutomationRecipesTab
        onSelectRecipeEvents={handleApplyRecipeEvents}
      />
    ),
  };

  const keysTab: TabItem = {
    id: "keys",
    label: "API Keys",
    badge: (
      <Badge variant="neutral" size="sm">
        {keys.length}
      </Badge>
    ),
    content: (
      <Card>
        <CardHeader>
          <CardTitle>Scoped API Keys</CardTitle>
          <CardDescription>
            Create access keys for your scripts, CI pipelines, or the browser
            extension. Only SHA-256 key digests are stored on the server, and
            full{" "}
            <code className="font-mono text-fg">gw_live_...</code> bearer
            tokens appear once at creation.
          </CardDescription>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-fg-secondary">
            <span>
              Setting up the Chrome extension? Create a key below with{" "}
              <span className="font-mono text-fg">transfers:write</span> and{" "}
              <span className="font-mono text-fg">transfers:read</span>.
            </span>
            <a
              href={CHROME_WEB_STORE_EXTENSION_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 font-medium text-accent hover:underline"
            >
              <span>Install from Chrome Web Store</span>
              <ExternalLinkIcon className="h-3.5 w-3.5" />
            </a>
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          {newToken && (
            <AlertBanner
              variant="success"
              title="Copy this API key now. It will never be shown again."
              action={
                <CopyButton
                  value={newToken}
                  label="Copy Token"
                  copiedLabel="Copied"
                  sensitive
                  autoClearSeconds={30}
                  size="sm"
                  onError={setError}
                />
              }
            >
              <code className="break-all font-mono text-xs text-fg">
                {newToken}
              </code>
            </AlertBanner>
          )}

          <form
            onSubmit={(e) => void handleCreateApiKey(e)}
            className="space-y-4 border-t border-border pt-4"
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <Input
                label="Key Label"
                type="text"
                required
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="CI Release Bot"
              />
              <Input
                label="Expires (Days, optional)"
                type="number"
                min={1}
                max={365}
                value={keyExpiryDays}
                onChange={(e) => setKeyExpiryDays(e.target.value)}
                placeholder="No expiration"
              />
              <Select
                label="Organization Scope"
                value={keyOrgId}
                onChange={(e) => setKeyOrgId(e.target.value)}
              >
                <option value="">Personal Account</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-fg-secondary">
                Permissions for this key
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {API_KEY_SCOPES.map((scope) => (
                  <div
                    key={scope}
                    className="rounded-lg border border-border bg-canvas px-3 py-2.5"
                  >
                    <Checkbox
                      label={
                        <span className="flex flex-col">
                          <span className="text-xs font-medium text-fg">
                            {API_SCOPE_DESCRIPTIONS[scope]}
                          </span>
                          <span className="font-mono text-[11px] text-muted">
                            {scope}
                          </span>
                        </span>
                      }
                      checked={selectedScopes.includes(scope)}
                      onChange={() => toggleScope(scope)}
                    />
                  </div>
                ))}
              </div>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={creatingKey}
              disabled={selectedScopes.length === 0 || !keyName.trim()}
            >
              {creatingKey ? "Generating Key..." : "Generate API Key"}
            </Button>
          </form>

            <div className="space-y-2 border-t border-border pt-4">
            {loading ? (
              <p className="text-xs text-muted">Loading API keys...</p>
            ) : keys.length === 0 ? (
              <EmptyState
                icon={<KeyIcon className="h-5 w-5" />}
                title="No API keys created yet"
                description="Generate a scoped key above to automate CLI transfers or connect the browser extension."
              />
            ) : (
              keys.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas px-4 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fg">
                        {item.name}
                      </span>
                      <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-fg-secondary">
                        {item.keyPrefix}...
                      </code>
                      {item.revokedAt ? (
                        <StatusBadge
                          status="burned"
                          label="Revoked"
                          size="sm"
                        />
                      ) : (
                        <StatusBadge
                          status="active"
                          label="Active"
                          size="sm"
                        />
                      )}
                    </div>
                    <p className="text-xs text-fg-secondary">
                      {item.scopes
                        .map((s) => API_SCOPE_DESCRIPTIONS[s] ?? s)
                        .join(" · ")}
                    </p>
                    <p className="break-all font-mono text-[11px] text-muted">
                      Scopes: {item.scopes.join(", ")}
                    </p>
                  </div>
                  {!item.revokedAt && (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => setPendingRevokeKeyId(item.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-surface gw-shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-canvas px-4 py-2.5">
              <div>
                <p className="text-xs font-semibold text-fg">
                  How to use an API key (5-second test)
                </p>
                <p className="mt-0.5 text-[11px] text-fg-secondary">
                  Send your token in the{" "}
                  <code className="font-mono text-fg">Authorization</code>{" "}
                  header, store it in your CI secret manager or shell
                  environment (never commit keys to git), and grant only the
                  scopes a script needs.
                </p>
              </div>
              <CopyButton
                value={API_CURL_QUICK_TEST}
                label="Copy curl test"
                copiedLabel="Copied"
                size="sm"
                onError={setError}
              />
            </div>
            <pre className="overflow-x-auto bg-surface px-4 py-3 font-mono text-xs leading-relaxed text-accent">
              {API_CURL_QUICK_TEST}
            </pre>
          </div>
        </CardContent>
      </Card>
    ),
  };

  const webhooksTab: TabItem = {
    id: "webhooks",
    label: "Webhooks & Deliveries",
    badge: (
      <Badge variant="neutral" size="sm">
        {webhooks.length}
      </Badge>
    ),
    content: (
      <Card>
        <CardHeader>
          <CardTitle>HMAC-Signed Webhooks</CardTitle>
          <CardDescription>
            Receive real-time alerts when transfers or client rooms are created,
            opened, or deleted. Payloads include event IDs and lifecycle states
            only (never filenames, labels, keys, or IPs) signed via{" "}
            <code className="font-mono text-fg">X-Gateward-Signature</code>.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="rounded-xl border border-border bg-canvas p-4 text-xs leading-relaxed text-fg-secondary space-y-1.5">
            <p className="font-semibold text-fg">
              Setup tips before registering an endpoint
            </p>
            <ul className="list-disc space-y-1 pl-4">
              <li>
                Use a public <code className="font-mono text-fg">https://</code>{" "}
                URL (localhost and internal private network addresses are blocked
                automatically).
              </li>
              <li>
                Copy your signing secret right after saving, since Gateward shows
                it once.
              </li>
              <li>
                Verify <code className="font-mono text-fg">X-Gateward-Signature</code>{" "}
                and <code className="font-mono text-fg">X-Gateward-Timestamp</code>{" "}
                before handling events; non-2xx responses retry automatically.
              </li>
              <li>
                Use <strong className="font-semibold text-fg">Send Test Event</strong>{" "}
                on any registered webhook below to inspect live headers, signed
                payloads, and HTTP responses.
              </li>
            </ul>
          </div>

          {newSigningSecret && (
            <AlertBanner
              variant="success"
              title="Copy this webhook signing secret now. It will never be displayed again."
              action={
                <CopyButton
                  value={newSigningSecret}
                  label="Copy Secret"
                  copiedLabel="Copied"
                  sensitive
                  autoClearSeconds={30}
                  size="sm"
                  onError={setError}
                />
              }
            >
              <code className="break-all font-mono text-xs text-fg">
                {newSigningSecret}
              </code>
            </AlertBanner>
          )}

          <form
            onSubmit={(e) => void handleCreateWebhook(e)}
            className="space-y-4 border-t border-border pt-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="HTTPS Endpoint URL"
                type="url"
                required
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://hooks.example.com/gateward"
              />
              <Select
                label="Organization Scope"
                value={webhookOrgId}
                onChange={(e) => setWebhookOrgId(e.target.value)}
              >
                <option value="">Personal Account</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-fg-secondary">
                Choose which events trigger notifications
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {WEBHOOK_EVENTS.map((ev) => (
                  <div
                    key={ev}
                    className="rounded-lg border border-border bg-canvas px-3 py-2.5"
                  >
                    <Checkbox
                      label={
                        <span className="flex flex-col">
                          <span className="text-xs font-medium text-fg">
                            {WEBHOOK_EVENT_DESCRIPTIONS[ev]}
                          </span>
                          <span className="font-mono text-[11px] text-muted">
                            {ev}
                          </span>
                        </span>
                      }
                      checked={selectedEvents.includes(ev)}
                      onChange={() => toggleEvent(ev)}
                    />
                  </div>
                ))}
              </div>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={creatingWebhook}
              disabled={selectedEvents.length === 0 || !webhookUrl.trim()}
            >
              {creatingWebhook
                ? "Registering Webhook..."
                : "Register Webhook"}
            </Button>
          </form>

          <div className="space-y-3 border-t border-border pt-4">
            {loading ? (
              <p className="text-xs text-muted">Loading webhooks...</p>
            ) : webhooks.length === 0 ? (
              <EmptyState
                icon={<CodeIcon className="h-5 w-5" />}
                title="No webhooks registered yet"
                description="Add an HTTPS webhook endpoint above or pick an Automation Recipe to pre-fill recommended events."
              />
            ) : (
              webhooks.map((hook) => (
                <div
                  key={hook.id}
                  className="min-w-0 space-y-3 rounded-lg border border-border bg-canvas p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="break-all font-mono text-xs font-medium text-fg">
                        {hook.url}
                      </p>
                      <p className="break-all font-mono text-[11px] text-muted">
                        Events: {hook.events.join(", ")}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={testingWebhookId === hook.id}
                        disabled={!hook.active}
                        onClick={() => void handleSendTestEvent(hook.id)}
                      >
                        {testingWebhookId === hook.id
                          ? "Sending test..."
                          : "Send Test Event"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleToggleDeliveries(hook.id)}
                      >
                        {expandedWebhookId === hook.id
                          ? "Hide Deliveries"
                          : "Deliveries"}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() => setPendingDeleteWebhookId(hook.id)}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>

                  {testResultsByWebhookId[hook.id] && (
                    <div className="space-y-3 border-t border-border pt-3">
                      {(() => {
                        const testResult = testResultsByWebhookId[hook.id]!;
                        return (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge
                                  variant={
                                    testResult.delivered ? "success" : "danger"
                                  }
                                  size="sm"
                                >
                                  {testResult.delivered
                                    ? "Test delivered"
                                    : "Test failed"}
                                </Badge>
                                <span className="text-xs text-fg-secondary">
                                  {testResult.statusCode
                                    ? `HTTP ${testResult.statusCode}`
                                    : "No HTTP response"}{" "}
                                  · {testResult.latencyMs} ms
                                </span>
                              </div>
                              <span className="font-mono text-xs text-muted">
                                Delivery: {testResult.deliveryId}
                              </span>
                            </div>

                            {testResult.error && (
                              <p className="rounded-md border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger-fg">
                                {testResult.error}
                              </p>
                            )}

                            {testResult.responseSnippet && (
                              <div className="min-w-0 space-y-1">
                                <p className="text-xs font-medium text-fg">
                                  Response snippet (bounded)
                                </p>
                                <pre className="overflow-x-auto rounded border border-border bg-surface p-2.5 font-mono text-xs text-fg-secondary">
                                  {testResult.responseSnippet}
                                </pre>
                              </div>
                            )}

                            <div className="grid gap-3 lg:grid-cols-2">
                              <div className="min-w-0 space-y-1">
                                <p className="text-xs font-medium text-fg">
                                  Signed request headers
                                </p>
                                <pre className="overflow-x-auto rounded border border-border bg-surface p-2.5 font-mono text-xs text-fg-secondary">
                                  {Object.entries(testResult.headers)
                                    .map(([k, v]) => `${k}: ${v}`)
                                    .join("\n")}
                                </pre>
                              </div>
                              <div className="min-w-0 space-y-1">
                                <p className="text-xs font-medium text-fg">
                                  Signed payload
                                </p>
                                <pre className="overflow-x-auto rounded border border-border bg-surface p-2.5 font-mono text-xs text-fg-secondary">
                                  {JSON.stringify(testResult.payload, null, 2)}
                                </pre>
                              </div>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  )}

                  {expandedWebhookId === hook.id && (
                    <div className="border-t border-border pt-3">
                      {loadingDeliveries ? (
                        <p className="text-xs text-muted">
                          Loading deliveries...
                        </p>
                      ) : deliveries.length === 0 ? (
                        <p className="text-xs text-muted">
                          No webhook deliveries recorded yet.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {deliveries.map((del) => (
                            <div
                              key={del.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-surface px-3 py-1.5 font-mono text-[11px]"
                            >
                              <span className="text-fg">{del.eventType}</span>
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
        </CardContent>
      </Card>
    ),
  };

  const cliTab: TabItem = {
    id: "cli",
    label: "CLI Quickstart",
    content: (
      <div className="space-y-6">
        <Card>
          <CardHeader className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Gateward CLI Automation Quickstart</CardTitle>
              <CardDescription>
                Run local AES-256-GCM encryption, chunked uploads, and receipt
                verification directly from terminal scripts or CI runners.
              </CardDescription>
            </div>
            <Link
              href="/docs"
              className="inline-flex items-center rounded-lg border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:border-border-strong hover:text-fg"
            >
              Read full CLI &amp; API documentation
            </Link>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-xl border border-border bg-canvas p-4 text-xs leading-relaxed text-fg-secondary space-y-1.5">
              <p className="font-semibold text-fg">Before you start</p>
              <ol className="list-decimal space-y-1 pl-4">
                <li>
                  Create a scoped token in the{" "}
                  <strong className="font-semibold text-fg">API Keys</strong> tab
                  (<code className="font-mono text-fg">transfers:write</code> +{" "}
                  <code className="font-mono text-fg">transfers:read</code>).
                </li>
                <li>
                  Confirm the CLI is installed in your shell with{" "}
                  <code className="font-mono text-fg">gateward --version</code>{" "}
                  (see <Link href="/docs" className="font-medium text-accent underline underline-offset-2 hover:text-accent-hover">/docs</Link> for install and build steps).
                </li>
                <li>
                  Export <code className="font-mono text-fg">GATEWARD_URL</code>{" "}
                  and <code className="font-mono text-fg">GATEWARD_API_KEY</code>{" "}
                  below, then run your first local encryption command.
                </li>
              </ol>
            </div>

            <div className="space-y-3">
              {CLI_SNIPPETS.map((snippet) => (
                <div
                  key={snippet.title}
                  className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface gw-shadow-card"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-canvas px-4 py-2">
                    <p className="text-xs font-semibold text-fg">
                      {snippet.title}
                    </p>
                    <CopyButton
                      value={snippet.command}
                      label="Copy Command"
                      copiedLabel="Copied"
                      size="sm"
                      onError={setError}
                    />
                  </div>
                  <pre className="overflow-x-auto px-4 py-3 font-mono text-xs leading-relaxed text-accent">
                    {snippet.command}
                  </pre>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Zero-Knowledge Browser Extension (MV3)</CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="success" size="sm">
                  Live on Chrome Web Store
                </Badge>
                <Badge variant="neutral" size="sm">
                  Chrome · Edge · Brave
                </Badge>
              </div>
            </div>
            <CardDescription>
              Encrypt notes, highlighted text, or up to 50 files directly in
              browser memory without extra dependencies or broad{" "}
              <span className="font-mono text-fg">&lt;all_urls&gt;</span>{" "}
              permissions.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-fg-secondary">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <a
                href={CHROME_WEB_STORE_EXTENSION_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`${buttonStyles({ variant: "primary", size: "sm" })} w-full justify-center sm:w-auto`}
              >
                <span>Install from Chrome Web Store</span>
                <ExternalLinkIcon className="h-3.5 w-3.5" />
              </a>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setActiveTab("keys")}
                className="w-full sm:w-auto"
              >
                Create API key
              </Button>
            </div>
            <div className="space-y-2 rounded-lg border border-border bg-canvas p-4">
              <p className="font-semibold text-fg">
                Setup with a scoped API key
              </p>
              <ol className="list-decimal space-y-1.5 pl-4">
                <li>
                  Install{" "}
                  <strong>Gateward: Private File &amp; Secret Share</strong>{" "}
                  from the Chrome Web Store (works on Chrome, Edge, Brave, and
                  Arc).
                </li>
                <li>
                  Generate a key in the <strong>API Keys</strong> tab with{" "}
                  <span className="font-mono text-fg">transfers:write</span> (add{" "}
                  <span className="font-mono text-fg">transfers:read</span> for
                  full connection checks).
                </li>
                <li>
                  Paste your{" "}
                  <span className="font-mono text-fg">gw_live_*</span> key in
                  the extension popup and click <strong>Save &amp; connect</strong>.
                  Encryption keys and plaintext never touch disk.
                </li>
              </ol>
            </div>
            <p className="text-muted">
              Compatible with{" "}
              <span className="font-mono text-fg">docs/PROTOCOL.md</span> v1/v2
              so links open natively in{" "}
              <span className="font-mono text-fg">/d/[id]</span> and{" "}
              <span className="font-mono text-fg">gateward receive</span>. For
              Firefox or source builds, load{" "}
              <span className="font-mono text-fg">extensions/browser/</span> in{" "}
              <span className="font-mono text-fg">about:debugging</span>.
            </p>
          </CardContent>
        </Card>
      </div>
    ),
  };

  const tabItems: TabItem[] = [recipesTab, webhooksTab, keysTab, cliTab];

  return (
    <div className="space-y-6">
      {error && (
        <AlertBanner variant="danger" onDismiss={() => setError(null)}>
          {error}
        </AlertBanner>
      )}

      <Tabs
        items={tabItems}
        value={activeTab}
        onChange={setActiveTab}
        ariaLabel="Developer Platform Sections"
        wrap
      />

      <ConfirmModal
        isOpen={Boolean(pendingRevokeKeyId)}
        onClose={() => {
          if (!confirmBusy) setPendingRevokeKeyId(null);
        }}
        eyebrow="Revoke API key"
        title="Revoke this API key?"
        description="Any scripts, CLI runners, or extensions using this key will lose access immediately. This cannot be undone."
        confirmLabel="Revoke API key"
        loading={confirmBusy}
        loadingLabel="Revoking..."
        onConfirm={async () => {
          if (!pendingRevokeKeyId) return;
          setConfirmBusy(true);
          try {
            await handleRevokeKey(pendingRevokeKeyId);
            setPendingRevokeKeyId(null);
          } finally {
            setConfirmBusy(false);
          }
        }}
      />

      <ConfirmModal
        isOpen={Boolean(pendingDeleteWebhookId)}
        onClose={() => {
          if (!confirmBusy) setPendingDeleteWebhookId(null);
        }}
        eyebrow="Delete webhook"
        title="Delete this webhook endpoint?"
        description="Gateward will stop sending signed event notifications to this URL immediately."
        confirmLabel="Delete webhook"
        loading={confirmBusy}
        loadingLabel="Deleting..."
        onConfirm={async () => {
          if (!pendingDeleteWebhookId) return;
          setConfirmBusy(true);
          try {
            await handleDeleteWebhook(pendingDeleteWebhookId);
            setPendingDeleteWebhookId(null);
          } finally {
            setConfirmBusy(false);
          }
        }}
      />
    </div>
  );
}
