"use client";

import { useEffect, useState } from "react";
import type { InitialRoomSummary } from "@/app/app/rooms/page";
import {
  AlertBanner,
  Badge,
  Button,
  DownloadIcon,
  EmptyState,
  HelpTip,
  Input,
  MessageSquareLockIcon,
  Select,
  StatusBadge,
} from "@/components/ui";
import { formatBytes } from "@/lib/transfers/format";

interface DecryptedRoomSummary {
  readonly title: string;
  readonly description?: string;
}

interface RoomsListPanelProps {
  readonly rooms: readonly InitialRoomSummary[];
  readonly decryptedRoomsById?: Readonly<Record<string, DecryptedRoomSummary>>;
  readonly isUnlocked?: boolean;
  readonly onOpenUnlockModal?: () => void;
  readonly isRoomBusy: boolean;
  readonly onOpenRoom: (room: InitialRoomSummary) => void;
  readonly onBurnRoom: (roomId: string) => void;
  readonly onDownloadReceipt: (roomId: string) => void;
}

export function RoomsListPanel({
  rooms,
  decryptedRoomsById = {},
  isUnlocked = false,
  onOpenUnlockModal,
  isRoomBusy,
  onOpenRoom,
  onBurnRoom,
  onDownloadReceipt,
}: RoomsListPanelProps) {
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "uploads_paused" | "expiring_24h" | "pin_required" | "retired"
  >("all");
  const [scopeFilter, setScopeFilter] = useState<"all" | "personal" | "org">(
    "all",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [renderNowMs, setRenderNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRenderNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const hasOrgRooms = rooms.some((r) => Boolean(r.organization_id));
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredRooms = rooms.filter((room) => {
    if (statusFilter === "active" && room.live_status !== "active") return false;
    if (
      statusFilter === "uploads_paused" &&
      (room.live_status !== "active" || !room.guest_uploads_paused)
    ) {
      return false;
    }
    if (statusFilter === "expiring_24h") {
      const remMs = new Date(room.expires_at).getTime() - renderNowMs;
      if (
        room.live_status !== "active" ||
        remMs <= 0 ||
        remMs > 86_400_000
      ) {
        return false;
      }
    }
    if (statusFilter === "pin_required" && !room.pin_required) return false;
    if (
      statusFilter === "retired" &&
      room.live_status !== "burned" &&
      room.live_status !== "expired"
    ) {
      return false;
    }
    if (scopeFilter === "personal" && room.organization_id) return false;
    if (scopeFilter === "org" && !room.organization_id) return false;
    if (!normalizedSearch) return true;
    const dec = decryptedRoomsById[room.id];
    return (
      room.id.toLowerCase().includes(normalizedSearch) ||
      Boolean(room.organization_name?.toLowerCase().includes(normalizedSearch)) ||
      Boolean(dec?.title.toLowerCase().includes(normalizedSearch)) ||
      Boolean(dec?.description?.toLowerCase().includes(normalizedSearch))
    );
  });

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-fg-secondary">
          Your Client Rooms ({filteredRooms.length}
          {filteredRooms.length !== rooms.length ? ` of ${rooms.length}` : ""})
        </h2>
      </div>

      {rooms.length === 0 ? (
        <EmptyState
          icon={<MessageSquareLockIcon className="h-5 w-5" />}
          title="No Client Rooms yet"
          description="Create a Client Room above when you and a client need a temporary two-way space to trade notes and files back and forth without creating client accounts."
        />
      ) : (
        <div className="space-y-3">
          {!isUnlocked && onOpenUnlockModal && (
            <AlertBanner
              variant="neutral"
              title="Client Room titles are encrypted"
              action={
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={onOpenUnlockModal}
                >
                  Unlock Vault
                </Button>
              }
            >
              Unlock your workspace keys in this browser to see room titles and
              search them privately.
            </AlertBanner>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 gw-shadow-card">
            <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-canvas p-0.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "active", label: "Open" },
                  { id: "uploads_paused", label: "Uploads paused" },
                  { id: "expiring_24h", label: "Expiring < 24h" },
                  { id: "pin_required", label: "Passcode" },
                  { id: "retired", label: "Expired / Deleted" },
                ] as const
              ).map((chip) => {
                const active = statusFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(chip.id)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      active
                        ? "bg-surface text-fg shadow-2xs ring-1 ring-border/80"
                        : "text-muted hover:text-fg"
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              {hasOrgRooms && (
                <Select
                  aria-label="Filter rooms by scope"
                  value={scopeFilter}
                  onChange={(e) =>
                    setScopeFilter(e.target.value as "all" | "personal" | "org")
                  }
                  className="w-auto py-1.5 text-xs"
                >
                  <option value="all">All scopes</option>
                  <option value="personal">Personal</option>
                  <option value="org">Team orgs</option>
                </Select>
              )}
              <div className="w-full sm:w-56">
                <Input
                  type="search"
                  aria-label="Search rooms by title, ID, or org"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search room title or ID..."
                  className="py-1.5 text-xs"
                />
              </div>
            </div>
          </div>

          {filteredRooms.length === 0 ? (
            <EmptyState
              icon={<MessageSquareLockIcon className="h-5 w-5" />}
              title="No Client Rooms match these filters"
              description="Reset your filter chips or search term to see all rooms."
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setStatusFilter("all");
                    setScopeFilter("all");
                    setSearchQuery("");
                  }}
                >
                  Reset filters
                </Button>
              }
            />
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface gw-shadow-card">
              {filteredRooms.map((room) => {
                const decrypted = decryptedRoomsById[room.id];
                return (
            <div
              key={room.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 text-xs transition-colors hover:bg-canvas/70 sm:px-5"
            >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      status={
                        room.live_status === "burned"
                          ? "burned"
                          : room.live_status === "expired"
                            ? "expired"
                            : "active"
                      }
                      label={
                        room.live_status === "burned"
                          ? "Deleted"
                          : room.live_status === "expired"
                            ? "Expired"
                            : "Open"
                      }
                    />
                    {room.live_status === "active" &&
                      room.guest_uploads_paused && (
                        <Badge variant="warning" size="sm">
                          Uploads paused
                        </Badge>
                      )}
                    {decrypted ? (
                      <span className="break-words font-display text-sm font-semibold text-fg">
                        {decrypted.title}
                      </span>
                    ) : (
                      <span className="break-all font-mono text-fg">{room.id}</span>
                    )}
                    {room.pin_required && (
                      <Badge variant="warning" size="sm">
                        Passcode
                      </Badge>
                    )}
                    {room.organization_name && (
                      <Badge variant="accent" size="sm">
                        {room.organization_name}
                      </Badge>
                    )}
                  </div>
                  {decrypted?.description && (
                    <p className="line-clamp-1 text-xs text-fg-secondary">
                      {decrypted.description}
                    </p>
                  )}
                  <p className="tabular-nums text-muted">
                    {decrypted && (
                      <>
                        <span className="font-mono text-[11px]">
                          {room.id.slice(0, 8)}
                        </span>
                        {" · "}
                      </>
                    )}
                    Items: {room.item_count}/{room.max_items} · Storage:{" "}
                    {formatBytes(room.used_bytes)}/
                    {formatBytes(room.max_total_bytes)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {room.live_status === "active" && (
                    <>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={isRoomBusy}
                        onClick={() => onOpenRoom(room)}
                      >
                        Open room
                      </Button>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => onBurnRoom(room.id)}
                        >
                          Close &amp; burn
                        </Button>
                        <HelpTip
                          align="end"
                          label="About Close & burn"
                          text="Immediately closes this Client Room and permanently deletes all notes and files inside it."
                        />
                      </div>
                    </>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onDownloadReceipt(room.id)}
                    leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                  >
                    Verified deletion certificate
                  </Button>
                </div>
            </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
