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
  readonly group: "Quick actions" | "Workspace pages" | "Client matters" | "Request templates";
  readonly label: string;
  readonly description: string;
  readonly keywords: string;
  readonly badge?: string;
  readonly onSelect: () => void;
}

interface CommandPaletteModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

const WORKSPACE_PAGES: ReadonlyArray<{
  href: string;
  label: string;
  description: string;
  keywords: string;
}> = [
  { href: "/app", label: "Overview", description: "Active transfers and workspace summary", keywords: "dashboard home overview" },
  { href: "/app/send", label: "Send transfer", description: "Encrypt files or secrets in browser RAM", keywords: "upload share transfer bulk" },
  { href: "/app/matters", label: "Matters", description: "Zero-knowledge encrypted client matter workspaces", keywords: "cases engagements clients" },
  { href: "/app/dropboxes", label: "Dropboxes", description: "Collect inbound encrypted client submissions", keywords: "intake checklist qr portal" },
  { href: "/app/rooms", label: "Exchange rooms", description: "Two-way encrypted client exchange rooms", keywords: "rooms chat collaborate" },
  { href: "/app/contacts", label: "Contacts", description: "Verified X25519 recipient identities", keywords: "address book keys recipients" },
  { href: "/app/team", label: "Team & policies", description: "Organizations, RBAC members, portals, and policies", keywords: "org members policy portal domains" },
  { href: "/app/audit", label: "Audit & receipts", description: "SHA-256 chains, Ed25519 receipts, compliance pack", keywords: "logs export verification governance" },
  { href: "/app/developer", label: "Developer", description: "Scoped API keys and signed webhooks", keywords: "api keys webhooks" },
  { href: "/app/settings", label: "Settings", description: "Passkeys, branding, custom storage, recovery", keywords: "account security passkey profile" },
  { href: "/app/billing", label: "Billing & plan", description: "Workspace tier and entitlements", keywords: "plan upgrade subscription" },
];

export function CommandPaletteModal({
  isOpen,
  onClose,
}: CommandPaletteModalProps) {
  if (!isOpen) {
    return null;
  }
  return <CommandPaletteInner onClose={onClose} />;
}

function CommandPaletteInner({ onClose }: { readonly onClose: () => void }) {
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
        label: "New dropbox",
        description: "Open an encrypted inbound intake link",
        keywords: "new dropbox checklist request intake",
        badge: "Action",
        onSelect: () => navigateTo("/app/dropboxes"),
      },
      {
        id: "action-room",
        group: "Quick actions",
        label: "New exchange room",
        description: "Create a bidirectional encrypted client room",
        keywords: "new exchange room collaborate",
        badge: "Action",
        onSelect: () => navigateTo("/app/rooms"),
      },
      {
        id: "action-matter",
        group: "Quick actions",
        label: "New matter",
        description: "Create a zero-knowledge client matter",
        keywords: "new matter workspace case client",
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
            description: "Decrypt workspace keys to search private matter titles",
            keywords: "unlock vault passkey password decrypt",
            badge: "Vault",
            onSelect: () => {
              onClose();
              openUnlockModal();
            },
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
            const title = meta?.title ?? `Matter ${m.id.slice(0, 8)}…`;
            const refCode = meta?.clientRef ? ` · ${meta.clientRef}` : "";
            return {
              id: `matter-${m.id}`,
              group: "Client matters",
              label: title,
              description: `${m.organization_name ?? "Personal matter"}${refCode}`,
              keywords: `${title} ${meta?.clientRef ?? ""} ${m.organization_name ?? ""} matter`,
              badge: "Matter",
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
      return {
        id: `tpl-${tpl.id}`,
        group: "Request templates",
        label: tpl.name,
        description: `${tpl.target_kind} template · ${tpl.category}${tpl.organization_name ? ` · ${tpl.organization_name}` : ""}`,
        keywords: `${tpl.name} ${tpl.category} ${tpl.target_kind} template`,
        badge: tpl.target_kind,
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

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % filteredItems.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setSelectedIndex(
          (prev) => (prev - 1 + filteredItems.length) % filteredItems.length,
        );
      }
      return;
    }
    if (e.key === "Enter") {
      const target = filteredItems[safeActiveIndex];
      if (target) {
        e.preventDefault();
        target.onSelect();
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-fg/30 px-4 pt-16 backdrop-blur-[2px] sm:pt-24"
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
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-elevated shadow-xl focus:outline-none"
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
            aria-label="Search workspace actions, pages, matters, and templates"
            value={queryText}
            onChange={(e) => {
              setQueryText(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Jump to action, page, decrypted matter, or template..."
            className="w-full bg-transparent text-sm text-fg placeholder:text-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 cursor-pointer rounded border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted hover:text-fg"
          >
            Esc
          </button>
        </div>

        {!isUnlocked && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-subtle px-4 py-2 text-xs">
            <span className="text-muted">
              Unlock vault to search private matters (searched locally in RAM).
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
            <div className="px-4 py-8 text-center text-xs text-muted">
              {isLoadingData
                ? "Loading workspace items..."
                : "No matching actions, pages, matters, or templates."}
            </div>
          ) : (
            <ul className="space-y-1">
              {filteredItems.map((item, idx) => {
                const isSelected = idx === safeActiveIndex;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => item.onSelect()}
                      className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? "bg-accent-soft text-fg"
                          : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-semibold text-fg">
                            {item.label}
                          </span>
                          <span className="shrink-0 text-[10px] text-muted">
                            {item.group}
                          </span>
                        </div>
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

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-subtle px-4 py-2 text-[11px] text-muted">
          <span>↑↓ Navigate · ↵ Open · Esc Close</span>
          <span>Zero-knowledge search: plaintext stays in browser RAM</span>
        </div>
      </div>
    </div>
  );
}
