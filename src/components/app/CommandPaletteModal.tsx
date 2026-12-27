"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { Badge, Button, useToast } from "@/components/ui";
import type { MatterMetadataPayload } from "@/lib/crypto";
import { decryptAccessibleMatterLabels } from "@/lib/matters/client";
import type { MatterListItem } from "@/lib/matters/validation";
import type { RequestTemplateItem } from "@/lib/templates/validation";
import { useDialogFocusTrap } from "@/lib/ui/focus-trap";

interface PaletteItem {
  readonly id: string;
  readonly group: "Quick actions" | "Workspace pages" | "Client Folders" | "Request templates";
  readonly label: string;
  readonly description: string;
  readonly keywords: string;
  readonly badge?: string;
  readonly onSelect: () => void;
}

interface CommandPaletteModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onOpenShortcuts?: () => void;
}

const WORKSPACE_PAGES: ReadonlyArray<{
  href: string;
  label: string;
  description: string;
  keywords: string;
}> = [
  { href: "/app", label: "Overview", description: "Active links and workspace summary", keywords: "dashboard home overview" },
  { href: "/app/send", label: "Send", description: "Encrypt files or secrets in your browser", keywords: "upload share transfer bulk" },
  { href: "/app/dropboxes", label: "File Requests", description: "Collect encrypted files from clients", keywords: "intake checklist qr portal dropboxes" },
  { href: "/app/rooms", label: "Client Rooms", description: "Two-way encrypted client rooms", keywords: "rooms chat collaborate exchange" },
  { href: "/app/matters", label: "Client Folders", description: "Encrypted folders organizing client work", keywords: "cases engagements clients matters" },
  { href: "/app/contacts", label: "Contacts", description: "Verified recipient identities", keywords: "address book keys recipients" },
  { href: "/app/audit", label: "Audit Log", description: "Activity trail, Sign-Off Receipts, compliance pack", keywords: "logs export verification governance receipts" },
  { href: "/app/team", label: "Team", description: "Organizations, members, portals, and policies", keywords: "org members policy portal domains" },
  { href: "/app/billing", label: "Billing", description: "Workspace plan and usage limits", keywords: "plan upgrade subscription" },
  { href: "/app/developer", label: "API & Integrations", description: "Scoped API keys and signed webhooks", keywords: "api keys webhooks developer cli" },
  { href: "/app/settings", label: "Settings", description: "Passkeys, branding, Custom Storage, recovery", keywords: "account security passkey profile" },
];

export function CommandPaletteModal({
  isOpen,
  onClose,
  onOpenShortcuts,
}: CommandPaletteModalProps) {
  if (!isOpen) {
    return null;
  }
  return (
    <CommandPaletteInner
      onClose={onClose}
      onOpenShortcuts={onOpenShortcuts}
    />
  );
}

function CommandPaletteInner({
  onClose,
  onOpenShortcuts,
}: {
  readonly onClose: () => void;
  readonly onOpenShortcuts?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const {
    userId,
    isUnlocked,
    canUnlockWithPassword,
    canUnlockWithPasskeyPrf,
    getKek,
    getPrivateKey,
    openUnlockModal,
    lockKeys,
  } = useVaultKey();

  const [queryText, setQueryText] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [matters, setMatters] = useState<readonly MatterListItem[]>([]);
  const [decryptedMatters, setDecryptedMatters] = useState<
    Record<string, MatterMetadataPayload>
  >({});
  const [templates, setTemplates] = useState<readonly RequestTemplateItem[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useDialogFocusTrap({
    isOpen: true,
    containerRef: panelRef,
    initialFocusRef: inputRef,
    closeOnEscape: true,
    onClose,
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [mattersRes, templatesRes] = await Promise.all([
          fetch("/api/matters", { cache: "no-store" }),
          fetch("/api/templates", { cache: "no-store" }),
        ]);
        const mattersJson = (await mattersRes.json().catch(() => null)) as {
          matters?: MatterListItem[];
        } | null;
        const templatesJson = (await templatesRes.json().catch(() => null)) as {
          templates?: RequestTemplateItem[];
        } | null;

        if (!cancelled) {
          if (mattersRes.ok && Array.isArray(mattersJson?.matters)) {
            setMatters(mattersJson.matters);
          }
          if (templatesRes.ok && Array.isArray(templatesJson?.templates)) {
            setTemplates(templatesJson.templates);
          }
        }
      } catch {
        // Ignore offline/network failures cleanly
      } finally {
        if (!cancelled) {
          setIsLoadingData(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Guardrail #3: decrypt matter titles strictly in browser RAM while unlocked and scrub on lock/unmount
  useEffect(() => {
    if (!isUnlocked || !userId) {
      queueMicrotask(() => setDecryptedMatters({}));
      return;
    }
    if (matters.length === 0) return;

    let cancelled = false;
    const kek = getKek();
    void decryptAccessibleMatterLabels({
      matters,
      userId,
      kek,
      getPrivateKey,
    }).then((nextMap) => {
      if (!cancelled) {
        setDecryptedMatters(nextMap);
      }
    });

    return () => {
      cancelled = true;
      queueMicrotask(() => setDecryptedMatters({}));
    };
  }, [isUnlocked, userId, matters, getKek, getPrivateKey]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const navigateTo = (href: string) => {
      onClose();
      router.push(href);
    };

    const quickActions: PaletteItem[] = [
      {
        id: "action-send",
        group: "Quick actions",
        label: "New transfer",
        description: "Encrypt and send a secret or file bundle",
        keywords: "new transfer compose encrypt send",
        badge: "Action",
        onSelect: () => navigateTo("/app/send"),
      },
      {
        id: "action-bulk",
        group: "Quick actions",
        label: "Bulk dispatch",
        description: "Send independent transfers or invites from a CSV",
        keywords: "bulk csv dispatch batch recipients",
        badge: "Action",
        onSelect: () => navigateTo("/app/send?tab=bulk"),
      },
      {
        id: "action-dropbox",
        group: "Quick actions",
        label: "New file request",
        description: "Create a private upload link for a client",
        keywords: "new file request dropbox checklist intake",
        badge: "Action",
        onSelect: () => navigateTo("/app/dropboxes"),
      },
      {
        id: "action-room",
        group: "Quick actions",
        label: "New client room",
        description: "Open a two-way encrypted room with a client",
        keywords: "new client room exchange collaborate",
        badge: "Action",
        onSelect: () => navigateTo("/app/rooms"),
      },
      {
        id: "action-matter",
        group: "Quick actions",
        label: "New client folder",
        description: "Create an encrypted Client Folder",
        keywords: "new client folder matter workspace case",
        badge: "Action",
        onSelect: () => navigateTo("/app/matters"),
      },
      isUnlocked
        ? {
            id: "action-lock-vault",
            group: "Quick actions",
            label: "Lock vault now",
            description: "Zero unlocked workspace keys from browser RAM",
            keywords: "lock vault clear ram keys security",
            badge: "Vault",
            onSelect: () => {
              lockKeys();
              toast.info(
                "Vault locked",
                "Decrypted keys were cleared from browser memory.",
              );
              onClose();
            },
          }
        : {
            id: "action-unlock-vault",
            group: "Quick actions",
            label: "Unlock vault",
            description: "Decrypt workspace keys to search private Client Folder titles",
            keywords: "unlock vault passkey password decrypt",
            badge: "Vault",
            onSelect: () => {
              onClose();
              openUnlockModal();
            },
          },
      {
        id: "action-replay-tour",
        group: "Quick actions",
        label: "Replay workspace tour",
        description: "Walk through the essentials and optional Gateward tips",
        keywords: "tour guide onboarding walkthrough replay help",
        badge: "Guide",
        onSelect: () => {
          onClose();
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("gw:replay-tour"));
          }
        },
      },
      ...(onOpenShortcuts
        ? [
            {
              id: "action-shortcuts",
              group: "Quick actions" as const,
              label: "Keyboard shortcuts",
              description: "View keyboard shortcuts (? in the workspace)",
              keywords: "keyboard shortcuts hotkeys help cheatsheet",
              badge: "Help",
              onSelect: () => {
                onClose();
                onOpenShortcuts();
              },
            },
          ]
        : []),
      {
        id: "action-public-home",
        group: "Quick actions",
        label: "Return to main site",
        description: "Open the Gateward home page (gateward.dev)",
        keywords: "home main site public landing page website",
        badge: "Site",
        onSelect: () => navigateTo("/"),
      },
    ];

    const pageItems: PaletteItem[] = WORKSPACE_PAGES.map((page) => ({
      id: `page-${page.href}`,
      group: "Workspace pages",
      label: page.label,
      description: page.description,
      keywords: `${page.label} ${page.href} ${page.keywords}`,
      onSelect: () => navigateTo(page.href),
    }));

    const matterItems: PaletteItem[] = isUnlocked
      ? matters
          .filter((m) => m.status === "active")
          .map((m) => {
            const meta = decryptedMatters[m.id];
            const title = meta?.title ?? `Client Folder ${m.id.slice(0, 8)}…`;
            const refCode = meta?.clientRef ? ` · ${meta.clientRef}` : "";
            return {
              id: `matter-${m.id}`,
              group: "Client Folders",
              label: title,
              description: `${m.organization_name ?? "Personal folder"}${refCode}`,
              keywords: `${title} ${meta?.clientRef ?? ""} ${m.organization_name ?? ""} client folder matter`,
              badge: "Folder",
              onSelect: () => navigateTo(`/app/send?matter=${m.id}`),
            };
          })
      : [];

    const templateItems: PaletteItem[] = templates.map((tpl) => {
      const targetPath =
        tpl.target_kind === "dropbox"
          ? `/app/dropboxes?template=${tpl.id}`
          : tpl.target_kind === "room"
            ? `/app/rooms?template=${tpl.id}`
            : `/app/send?template=${tpl.id}`;
      const kindLabel =
        tpl.target_kind === "dropbox"
          ? "File Request"
          : tpl.target_kind === "room"
            ? "Client Room"
            : "Send";
      return {
        id: `tpl-${tpl.id}`,
        group: "Request templates",
        label: tpl.name,
        description: `${kindLabel} template · ${tpl.category}${tpl.organization_name ? ` · ${tpl.organization_name}` : ""}`,
        keywords: `${tpl.name} ${tpl.category} ${tpl.target_kind} ${kindLabel} template`,
        badge: kindLabel,
        onSelect: () => navigateTo(targetPath),
      };
    });

    return [...quickActions, ...matterItems, ...templateItems, ...pageItems];
  }, [
    isUnlocked,
    matters,
    decryptedMatters,
    templates,
    router,
    onClose,
    lockKeys,
    openUnlockModal,
    toast,
    onOpenShortcuts,
  ]);

  const filteredItems = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    );
  }, [allItems, queryText]);

  const safeActiveIndex =
    filteredItems.length === 0
      ? 0
      : Math.min(selectedIndex, filteredItems.length - 1);
  const activeOptionId =
    filteredItems[safeActiveIndex] !== undefined
      ? `cmd-opt-${filteredItems[safeActiveIndex]!.id}`
      : undefined;

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filteredItems.length > 0) {
        const nextIndex = (safeActiveIndex + 1) % filteredItems.length;
        setSelectedIndex(nextIndex);
        itemRefs.current[nextIndex]?.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filteredItems.length > 0) {
        const nextIndex =
          (safeActiveIndex - 1 + filteredItems.length) % filteredItems.length;
        setSelectedIndex(nextIndex);
        itemRefs.current[nextIndex]?.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (e.key === "Enter" && e.target === inputRef.current) {
      const target = filteredItems[safeActiveIndex];
      if (target) {
        e.preventDefault();
        target.onSelect();
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-fg/25 px-4 pt-16 backdrop-blur-[2px] sm:pt-24"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Workspace command palette"
        tabIndex={-1}
        className="gw-animate-panel w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-elevated focus:outline-none"
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4 shrink-0 text-muted"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            aria-label="Search workspace actions, pages, folders, and templates"
            value={queryText}
            onChange={(e) => {
              setQueryText(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Jump to action, page, client folder, or template..."
            className="w-full bg-transparent text-sm text-fg placeholder:text-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="shrink-0 cursor-pointer rounded-md border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted transition-colors hover:border-border-strong hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Esc
          </button>
        </div>

        {!isUnlocked && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-canvas px-4 py-2 text-xs">
            <span className="text-muted">
              Unlock vault to search private Client Folders in your browser.
            </span>
            {(canUnlockWithPassword || canUnlockWithPasskeyPrf) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onClose();
                  openUnlockModal();
                }}
              >
                Unlock vault
              </Button>
            )}
          </div>
        )}

        <div className="max-h-96 overflow-y-auto p-2">
          {filteredItems.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-muted">
              {isLoadingData
                ? "Loading workspace items..."
                : "No matching actions, pages, folders, or templates."}
            </div>
          ) : (
            <ul
              id="command-palette-listbox"
              role="listbox"
              aria-label="Workspace commands"
              className="space-y-0.5"
            >
              {filteredItems.map((item, idx) => {
                const isSelected = idx === safeActiveIndex;
                const showGroupHeader =
                  idx === 0 || filteredItems[idx - 1]?.group !== item.group;
                return (
                  <li key={item.id} role="presentation">
                    {showGroupHeader && (
                      <div
                        className={`px-3 text-[11px] font-medium text-muted ${
                          idx === 0 ? "pt-1 pb-1" : "mt-2 border-t border-border/70 pt-2.5 pb-1"
                        }`}
                      >
                        {item.group}
                      </div>
                    )}
                    <button
                      id={`cmd-opt-${item.id}`}
                      role="option"
                      aria-selected={isSelected}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => item.onSelect()}
                      className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        isSelected
                          ? "bg-accent-soft text-accent ring-1 ring-inset ring-accent/20"
                          : "text-fg-secondary hover:bg-canvas hover:text-fg"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-fg">
                          {item.label}
                        </span>
                        <p className="truncate text-[11px] text-muted">
                          {item.description}
                        </p>
                      </div>
                      {item.badge && (
                        <Badge
                          size="sm"
                          variant={isSelected ? "accent" : "neutral"}
                        >
                          {item.badge}
                        </Badge>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-canvas px-4 py-2 text-[11px] text-muted">
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1 py-0.5 font-mono text-[10px] text-fg-secondary">
                ↑
              </kbd>
              <kbd className="rounded border border-border bg-surface px-1 py-0.5 font-mono text-[10px] text-fg-secondary">
                ↓
              </kbd>
              <span>Navigate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1 py-0.5 font-mono text-[10px] text-fg-secondary">
                ↵
              </kbd>
              <span>Open</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary">
                Esc
              </kbd>
              <span>Close</span>
            </span>
          </span>
          <span>Zero-knowledge search: plaintext stays in browser RAM</span>
        </div>
      </div>
    </div>
  );
}
