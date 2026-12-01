"use client";

import type { InitialRoomSummary } from "@/app/app/rooms/page";
import {
  Badge,
  Button,
  Card,
  CardContent,
  DownloadIcon,
  EmptyState,
  HelpTip,
  MessageSquareLockIcon,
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
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-fg-secondary">
          Your Client Rooms ({rooms.length})
        </h2>
      </div>

      {rooms.length === 0 ? (
        <EmptyState
          icon={<MessageSquareLockIcon className="h-5 w-5" />}
          title="No Client Rooms yet"
          description="Create a Client Room above when you and a client need a temporary two-way space to trade notes and files back and forth without creating client accounts."
        />
      ) : (
        <div className="space-y-2.5">
          {rooms.map((room) => (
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
    </section>
  );
}
