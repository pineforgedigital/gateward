"use client";

import { useState } from "react";
import type { InitialRoomSummary } from "@/app/app/rooms/page";
import {
  Badge,
  Button,
  Card,
  CardContent,
  DownloadIcon,
  EmptyState,
  HelpTip,
  Input,
  MessageSquareLockIcon,
  Select,
  StatusBadge,
} from "@/components/ui";
import { formatBytes } from "@/lib/transfers/format";

interface RoomsListPanelProps {
  readonly rooms: readonly InitialRoomSummary[];
  readonly isRoomBusy: boolean;
  readonly onOpenRoom: (room: InitialRoomSummary) => void;
  readonly onBurnRoom: (roomId: string) => void;
  readonly onDownloadReceipt: (roomId: string) => void;
}

export function RoomsListPanel({
  rooms,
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
  const [renderNowMs] = useState(() => Date.now());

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
    return (
      room.id.toLowerCase().includes(normalizedSearch) ||
      Boolean(room.organization_name?.toLowerCase().includes(normalizedSearch))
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
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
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
                    onClick={() => setStatusFilter(chip.id)}
                    className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:text-fg"
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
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
              <div className="w-52">
                <Input
                  type="search"
                  aria-label="Search rooms by ID or org"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search room ID..."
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
            <div className="space-y-2.5">
              {filteredRooms.map((room) => (
            <Card key={room.id}>
              <CardContent className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1.5">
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
                    <span className="font-mono text-fg">{room.id}</span>
                    {room.pin_required && (
                      <Badge variant="warning" size="sm">
                        Passcode
                      </Badge>
                    )}
                    {room.organization_name && (
                      <Badge variant="info" size="sm">
                        {room.organization_name}
                      </Badge>
                    )}
                  </div>
                  <p className="text-muted">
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
              </CardContent>
            </Card>
          ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
