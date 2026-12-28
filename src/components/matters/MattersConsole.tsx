"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  MatterDetailDrawer,
  type DecryptedMatterItem,
} from "@/components/matters/MatterDetailDrawer";
import { TemplatesManager } from "@/components/templates/TemplatesManager";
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
  EmptyState,
  FolderLockIcon,
  HelpTip,
  Input,
  PageGuide,
  PlusIcon,
  SectionHeader,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  UnlockIcon,
  useToast,
  type TabItem,
} from "@/components/ui";
import {
  decodeBase64Url,
  encodeBase64Url,
  encryptOrgMatterMeta,
  encryptPersonalMatterMeta,
  generateMatterKey,
  type MatterMetadataPayload,
  unwrapMatterKeyForMember,
  wrapMatterKeyForMembers,
} from "@/lib/crypto";
import { PLAN_CATALOG, type PlanTier } from "@/lib/entitlements/plans";
import { decryptAccessibleMatterLabels } from "@/lib/matters/client";
import type { MatterOrgOption } from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import type { RequestTemplateItem } from "@/lib/templates/validation";

interface MattersConsoleProps {
  readonly userId: string;
  readonly initialMatters: readonly MatterListItem[];
  readonly initialTemplates: readonly RequestTemplateItem[];
  readonly organizations: readonly MatterOrgOption[];
  readonly planTier: PlanTier;
}

export function MattersConsole({
  userId,
  initialMatters,
  initialTemplates,
  organizations,
  planTier,
}: MattersConsoleProps) {
  const toast = useToast();
  const {
    isUnlocked,
    canUnlockWithPassword,
    canUnlockWithPasskeyPrf,
    getKek,
    getPrivateKey,
    openUnlockModal,
  } = useVaultKey();

  const [matters, setMatters] = useState<readonly MatterListItem[]>(
    initialMatters,
  );
  const [templates, setTemplates] = useState<readonly RequestTemplateItem[]>(
    initialTemplates,
  );
  const [decryptedById, setDecryptedById] = useState<
    Record<string, MatterMetadataPayload>
  >({});

  const [activeTab, setActiveTab] = useState<"matters" | "templates">(
    "matters",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "active" | "all" | "burned"
  >("active");
  const [showCreateForm, setShowCreateForm] = useState(
    () => initialMatters.length === 0,
  );

  // Create form state
  const [scopeOrgId, setScopeOrgId] = useState("");
  const [clientNameInput, setClientNameInput] = useState("");
  const [matterRefInput, setMatterRefInput] = useState("");
  const [notesInput, setNotesInput] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Drawer state
  const [selectedMatterId, setSelectedMatterId] = useState<string | null>(null);
  const [isDrawerBusy, setIsDrawerBusy] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  useEffect(() => {
    if (!isUnlocked) {
      return;
    }

    let cancelled = false;
    const kek = getKek();

    (async () => {
      const next = await decryptAccessibleMatterLabels({
        matters,
        userId,
        kek,
        getPrivateKey,
      });
      if (!cancelled) {
        setDecryptedById(next);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isUnlocked, matters, userId, getKek, getPrivateKey]);

  const effectiveDecryptedById = isUnlocked ? decryptedById : {};

  async function refreshMatters() {
    const res = await fetch("/api/matters", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { matters: MatterListItem[] };
      setMatters(data.matters);
    }
  }

  async function handleCreateMatter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!clientNameInput.trim() || isCreating) return;

    if (!isUnlocked) {
      openUnlockModal();
      return;
    }

    setErrorMsg(null);
    setUpgradeNotice(null);
    setIsCreating(true);

    const matterId = crypto.randomUUID();
    const metaPayload: MatterMetadataPayload = {
      version: 1,
      title: clientNameInput.trim(),
      ...(matterRefInput.trim() ? { clientRef: matterRefInput.trim() } : {}),
      ...(notesInput.trim() ? { notes: notesInput.trim() } : {}),
    };

    let matterKey: Uint8Array<ArrayBuffer> | null = null;

    try {
      let encryptedMetaB64: string;
      let envelopesPayload:
        | {
            user_id: string;
            recipient_key_version: number;
            ephemeral_public_key: string;
            wrapped_matter_key: string;
          }[]
        | undefined;

      if (scopeOrgId) {
        const org = organizations.find((o) => o.id === scopeOrgId);
        if (!org || org.recipients.length === 0) {
          throw new Error(
            "Organization active member keys could not be resolved.",
          );
        }
        matterKey = generateMatterKey();
        const [encryptedMetaBytes, wrapped] = await Promise.all([
          encryptOrgMatterMeta(metaPayload, matterKey, matterId),
          wrapMatterKeyForMembers(
            matterKey,
            org.recipients.map((r) => ({
              userId: r.userId,
              publicKey: decodeBase64Url(r.publicKey),
              keyVersion: r.keyVersion,
            })),
            matterId,
          ),
        ]);
        encryptedMetaB64 = encodeBase64Url(encryptedMetaBytes);
        envelopesPayload = wrapped.map((w) => ({
          user_id: w.userId,
          recipient_key_version: w.keyVersion ?? 1,
          ephemeral_public_key: encodeBase64Url(w.ephemeralPublicKey),
          wrapped_matter_key: encodeBase64Url(w.wrappedMatterKey),
        }));
      } else {
        const kek = getKek();
        if (!kek) {
          openUnlockModal();
          return;
        }
        const encryptedMetaBytes = await encryptPersonalMatterMeta(
          metaPayload,
          kek,
          matterId,
          userId,
        );
        encryptedMetaB64 = encodeBase64Url(encryptedMetaBytes);
      }

      const res = await fetch("/api/matters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matter_id: matterId,
          ...(scopeOrgId ? { organization_id: scopeOrgId } : {}),
          encrypted_matter_meta: encryptedMetaB64,
          ...(envelopesPayload ? { recipient_envelopes: envelopesPayload } : {}),
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
        matter?: MatterListItem;
      } | null;

      if (res.status === 403 && payload?.error === "PLAN_UPGRADE_REQUIRED") {
        setUpgradeNotice(
          payload.message ??
            "Upgrade your Gateward plan to create additional active client matters.",
        );
        return;
      }

      if (!res.ok || !payload?.matter) {
        throw new Error(payload?.error ?? "Failed to create matter.");
      }

      setClientNameInput("");
      setMatterRefInput("");
      setNotesInput("");
      setMatters((prev) => [payload.matter!, ...prev]);
      setDecryptedById((prev) => ({ ...prev, [matterId]: metaPayload }));
      toast.success(
        "Client Folder created",
        `Created encrypted folder "${metaPayload.title}".`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to create matter.",
      );
    } finally {
      if (matterKey) {
        matterKey.fill(0);
      }
      setIsCreating(false);
    }
  }

  async function handleUpdateMatterMetadata(
    matter: MatterListItem,
    nextMeta: MatterMetadataPayload,
  ): Promise<boolean> {
    if (!isUnlocked) {
      openUnlockModal();
      return false;
    }

    setDrawerError(null);
    setIsDrawerBusy(true);
    let matterKey: Uint8Array<ArrayBuffer> | null = null;

    try {
      let encryptedMetaB64: string;
      if (matter.organization_id === null) {
        const kek = getKek();
        if (!kek) {
          openUnlockModal();
          return false;
        }
        const bytes = await encryptPersonalMatterMeta(
          nextMeta,
          kek,
          matter.id,
          userId,
        );
        encryptedMetaB64 = encodeBase64Url(bytes);
      } else {
        if (!matter.key_envelope) {
          throw new Error("Missing X25519 envelope for this team matter.");
        }
        const privKey =
          getPrivateKey(matter.key_envelope.recipient_key_version) ??
          getPrivateKey();
        if (!privKey) {
          openUnlockModal();
          return false;
        }
        matterKey = await unwrapMatterKeyForMember(
          decodeBase64Url(matter.key_envelope.wrapped_matter_key),
          decodeBase64Url(matter.key_envelope.ephemeral_public_key),
          privKey,
          matter.id,
          userId,
        );
        const bytes = await encryptOrgMatterMeta(nextMeta, matterKey, matter.id);
        encryptedMetaB64 = encodeBase64Url(bytes);
      }

      const res = await fetch(`/api/matters/${matter.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ encrypted_matter_meta: encryptedMetaB64 }),
      });

      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        matter?: MatterListItem;
      } | null;

      if (!res.ok) {
        throw new Error(payload?.error ?? "Failed to update matter metadata.");
      }

      setDecryptedById((prev) => ({ ...prev, [matter.id]: nextMeta }));
      await refreshMatters();
      return true;
    } catch (err) {
      setDrawerError(
        err instanceof Error ? err.message : "Failed to update matter.",
      );
      return false;
    } finally {
      if (matterKey) {
        matterKey.fill(0);
      }
      setIsDrawerBusy(false);
    }
  }

  async function handleSetMatterStatus(
    matterId: string,
    status: "active" | "closed",
  ) {
    setDrawerError(null);
    setIsDrawerBusy(true);
    try {
      const res = await fetch(`/api/matters/${matterId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(payload?.error ?? "Failed to update matter status.");
      }
      await refreshMatters();
    } catch (err) {
      setDrawerError(
        err instanceof Error ? err.message : "Failed to update matter status.",
      );
    } finally {
      setIsDrawerBusy(false);
    }
  }

  async function handleCloseAndBurnMatter(matterId: string) {
    setDrawerError(null);
    setIsDrawerBusy(true);
    try {
      const res = await fetch(`/api/matters/${matterId}/close-burn`, {
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(payload?.error ?? "Failed to shred matter.");
      }
      await refreshMatters();
      setSelectedMatterId(null);
      toast.success(
        "Client Folder deleted",
        "All linked links, File Requests, and Client Rooms were permanently deleted.",
      );
    } catch (err) {
      setDrawerError(
        err instanceof Error ? err.message : "Failed to shred matter.",
      );
    } finally {
      setIsDrawerBusy(false);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleMatters = matters.filter((m) => {
    if (statusFilter === "active" && m.status === "burned") return false;
    if (statusFilter === "burned" && m.status !== "burned") return false;
    if (!normalizedQuery) return true;
    const meta = effectiveDecryptedById[m.id];
    const haystack = [
      m.id,
      m.organization_name ?? "",
      meta?.title ?? "",
      meta?.clientRef ?? "",
      meta?.notes ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  const selectedMatter = selectedMatterId
    ? matters.find((m) => m.id === selectedMatterId) ?? null
    : null;
  const selectedDrawerItem: DecryptedMatterItem | null = selectedMatter
    ? {
        raw: selectedMatter,
        unlocked: Boolean(effectiveDecryptedById[selectedMatter.id]),
        metadata: effectiveDecryptedById[selectedMatter.id] ?? null,
      }
    : null;

  const activeCount = matters.filter((m) => m.status === "active").length;

  const tabItems: TabItem[] = [
    {
      id: "matters",
      label: "Client Folders",
      badge: <Badge variant="neutral" size="sm">{matters.length}</Badge>,
      content: (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">
              Group client transfers, requests, and rooms inside one encrypted folder.
            </p>
            <Button
              type="button"
              variant={showCreateForm ? "secondary" : "primary"}
              size="sm"
              leftIcon={
                showCreateForm ? undefined : <PlusIcon className="h-3.5 w-3.5" />
              }
              onClick={() => setShowCreateForm((prev) => !prev)}
            >
              {showCreateForm ? "Hide form" : "New Client Folder"}
            </Button>
          </div>

          {showCreateForm && (
          <Card>
            <CardHeader>
              <CardTitle>Create Encrypted Client Folder</CardTitle>
              <CardDescription>
                Client names, folder references, and notes are locked inside
                your browser before reaching Gateward storage.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form
                onSubmit={(e) => void handleCreateMatter(e)}
                className="grid gap-4 sm:grid-cols-4"
              >
                <Input
                  id="matter-client-name"
                  label="Client or Folder Name (Encrypted)"
                  required
                  maxLength={120}
                  value={clientNameInput}
                  onChange={(e) => setClientNameInput(e.target.value)}
                  placeholder="e.g., Acme Corp: Q4 Tax Audit"
                  wrapperClassName="sm:col-span-2"
                />

                <Input
                  id="matter-ref"
                  label="Reference Code (Optional)"
                  maxLength={80}
                  value={matterRefInput}
                  onChange={(e) => setMatterRefInput(e.target.value)}
                  placeholder="e.g., TAX-2026-042"
                />

                <Select
                  id="matter-scope"
                  label="Ownership & Access"
                  value={scopeOrgId}
                  onChange={(e) => setScopeOrgId(e.target.value)}
                >
                  <option value="">Personal Folder (Only you)</option>
                  {organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      Team: {org.name} ({org.recipients.length}{" "}
                      {org.recipients.length === 1 ? "member" : "members"})
                    </option>
                  ))}
                </Select>

                <Textarea
                  id="matter-notes"
                  label="Private Folder Notes (Optional · Encrypted)"
                  rows={2}
                  maxLength={2000}
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="Engagement partner instructions, client reference notes, or checklist..."
                  wrapperClassName="sm:col-span-4"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-4">
                  <span className="text-xs text-muted">
                    {isUnlocked
                      ? "Vault unlocked. Ready to encrypt metadata locally."
                      : "Vault unlock required to encrypt folder metadata."}
                  </span>
                  <Button
                    type="submit"
                    variant="primary"
                    loading={isCreating}
                    disabled={!clientNameInput.trim()}
                  >
                    {isCreating ? "Creating Folder..." : "Create Client Folder"}
                  </Button>
                </div>
              </form>

              {upgradeNotice && (
                <AlertBanner
                  variant="warning"
                  action={
                    <Link
                      href="/app/billing"
                      className={buttonStyles({
                        variant: "primary",
                        size: "sm",
                      })}
                    >
                      View Plans &amp; Upgrade
                    </Link>
                  }
                >
                  {upgradeNotice}
                </AlertBanner>
              )}
            </CardContent>
          </Card>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Input
              id="matter-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter unlocked folders by client name or ref..."
              wrapperClassName="w-full sm:min-w-64 sm:max-w-sm"
            />
            <div className="flex items-center gap-2">
              <Select
                aria-label="Filter folder status"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(
                    e.target.value as "active" | "all" | "burned",
                  )
                }
                className="w-auto text-xs"
              >
                <option value="active">Active &amp; Closed</option>
                <option value="all">All Client Folders</option>
                <option value="burned">Burned / Deleted</option>
              </Select>
            </div>
          </div>

          {visibleMatters.length === 0 ? (
            <EmptyState
              icon={<FolderLockIcon className="h-5 w-5" />}
              title="No Client Folders match"
              description="Create an encrypted Client Folder above to group transfers, File Requests, and Client Rooms under one lifecycle, or explore Request Templates to reuse intake checklists."
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setActiveTab("templates")}
                >
                  Browse Request Templates
                </Button>
              }
            />
          ) : (
            <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border gw-shadow-card md:grid-cols-2">
              {visibleMatters.map((m) => {
                const meta = effectiveDecryptedById[m.id];
                const displayName = meta
                  ? meta.title
                  : `Encrypted Client Folder (${m.id.slice(0, 8)})`;

                return (
                  <div
                    key={m.id}
                    className="flex flex-col justify-between gap-4 bg-surface p-5 transition-colors hover:bg-canvas/70"
                  >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge
                              status={
                                m.status === "burned"
                                  ? "burned"
                                  : m.status === "closed"
                                    ? "expired"
                                    : "active"
                              }
                              label={m.status === "closed" ? "Closed" : undefined}
                            />
                            {m.organization_name ? (
                              <Badge variant="accent" size="sm">
                                {m.organization_name}
                              </Badge>
                            ) : (
                              <Badge variant="neutral" size="sm">
                                Personal
                              </Badge>
                            )}
                          </div>
                          {meta?.clientRef && (
                            <span className="font-mono text-xs text-muted">
                              {meta.clientRef}
                            </span>
                          )}
                        </div>

                        <h3 className="font-display text-sm font-semibold text-fg">
                          {displayName}
                        </h3>

                        {meta?.notes && (
                          <p className="line-clamp-2 text-xs text-muted">
                            {meta.notes}
                          </p>
                        )}

                        <p className="text-[11px] text-muted tabular-nums">
                          {m.counts.transfers} links · {m.counts.dropboxes}{" "}
                          File Requests · {m.counts.rooms} Client Rooms
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setDrawerError(null);
                            setSelectedMatterId(m.id);
                          }}
                        >
                          Open Folder
                        </Button>

                        {m.status === "active" && (
                          <div className="flex flex-wrap gap-1.5">
                            <Link
                              href={`/app/send?matter=${m.id}`}
                              className={buttonStyles({
                                variant: "ghost",
                                size: "sm",
                              })}
                            >
                              + Send
                            </Link>
                            <Link
                              href={`/app/dropboxes?matter=${m.id}`}
                              className={buttonStyles({
                                variant: "ghost",
                                size: "sm",
                              })}
                            >
                              + File Request
                            </Link>
                            <Link
                              href={`/app/rooms?matter=${m.id}`}
                              className={buttonStyles({
                                variant: "ghost",
                                size: "sm",
                              })}
                            >
                              + Client Room
                            </Link>
                          </div>
                        )}
                      </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ),
    },
    {
      id: "templates",
      label: "Request Templates",
      badge: <Badge variant="neutral" size="sm">{templates.length}</Badge>,
      content: (
        <TemplatesManager
          initialTemplates={templates}
          organizations={organizations.map((o) => ({ id: o.id, name: o.name }))}
          onTemplatesChanged={setTemplates}
        />
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow={`Client Workspaces & Templates · ${PLAN_CATALOG[planTier].displayName} plan`}
        title="Client Folders & Templates"
        titleAddon={
          <HelpTip
            label="About Client Folders"
            text="Client Folders group related links, File Requests, and Client Rooms under one encrypted workspace that you can close and delete together."
          />
        }
        description="Group encrypted links, File Requests, and Client Rooms under private Client Folders with one-click Close & burn."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="neutral" size="sm">
              {activeCount} active
            </Badge>
            {isUnlocked && (
              <StatusBadge status="unlocked" label="Vault Unlocked" />
            )}
          </div>
        }
      />

      <PageGuide
        storageKey="matters"
        defaultOpen={matters.length === 0}
        summary="A Client Folder is a private organizer ONLY your team sees — clients never get access to it. Use it to group a client's transfers, File Requests, and Client Rooms together."
        steps={[
          {
            title: "Create a folder",
            detail: "Example: \"Smith Family 2026 Tax Return\" (encrypted in your browser).",
          },
          {
            title: "Link client activity",
            detail: "Assign outgoing sends, File Requests, and Client Rooms to the folder.",
          },
          {
            title: "Close & burn together",
            detail: "When the job ends, delete every linked item inside the folder in one click.",
          },
        ]}
        compareNote="Want to trade messages and files directly WITH a client? Use a Client Room instead."
        compareLinks={[
          { label: "Open Client Rooms", href: "/app/rooms" },
          { label: "Create a File Request", href: "/app/dropboxes" },
        ]}
      />

      {errorMsg && (
        <AlertBanner variant="danger" onDismiss={() => setErrorMsg(null)}>
          {errorMsg}
        </AlertBanner>
      )}

      {!isUnlocked && (
        <AlertBanner
          variant="neutral"
          action={
            <Button
              type="button"
              variant="primary"
              size="sm"
              leftIcon={<UnlockIcon className="h-3.5 w-3.5" />}
              onClick={openUnlockModal}
            >
              Unlock Vault Keys
            </Button>
          }
        >
          Client Folder titles and notes stay encrypted in your browser. Unlock
          your Vault to reveal folder names or create new Client Folders.
        </AlertBanner>
      )}

      <Tabs
        items={tabItems}
        value={activeTab}
        onChange={(id) => setActiveTab(id as "matters" | "templates")}
        wrap
      />

      <MatterDetailDrawer
        key={
          selectedDrawerItem
            ? `${selectedDrawerItem.raw.id}-${selectedDrawerItem.unlocked ? "u" : "l"}`
            : "closed"
        }
        item={selectedDrawerItem}
        templates={templates}
        isBusy={isDrawerBusy}
        errorMsg={drawerError}
        canUnlockVault={canUnlockWithPassword || canUnlockWithPasskeyPrf}
        onOpenUnlockModal={openUnlockModal}
        onClose={() => {
          setDrawerError(null);
          setSelectedMatterId(null);
        }}
        onUpdateMetadata={handleUpdateMatterMetadata}
        onSetStatus={handleSetMatterStatus}
        onCloseAndBurn={handleCloseAndBurnMatter}
      />
    </div>
  );
}
