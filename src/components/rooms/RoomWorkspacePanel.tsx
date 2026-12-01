"use client";

import { useState, type FormEvent } from "react";
import { DocumentCaptureModal } from "@/components/shared/DocumentCaptureModal";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DownloadIcon,
  EmptyState,
  HelpTip,
  Input,
  LockIcon,
  MessageSquareLockIcon,
} from "@/components/ui";
import { formatBytes } from "@/lib/transfers/format";

export interface DecryptedRoomItemView {
  readonly id: string;
  readonly seq: number;
  readonly authorRole: "host" | "guest";
  readonly kind: "note" | "file";
  readonly createdAt: string;
  readonly noteText?: string;
  readonly filename?: string;
  readonly originalSizeBytes: number;
  readonly chunkCount: number;
}

export interface OpenedRoomState {
  readonly roomId: string;
  readonly title: string;
  readonly description?: string;
  readonly roomKey: Uint8Array<ArrayBuffer>;
  readonly pinKey?: Uint8Array<ArrayBuffer>;
  readonly items: readonly DecryptedRoomItemView[];
}

interface RoomWorkspacePanelProps {
  openedRoom: OpenedRoomState;
  noteInput: string;
  onNoteInputChange: (value: string) => void;
  selectedFile: File | null;
  onSelectedFileChange: (file: File | null) => void;
  isRoomBusy: boolean;
  onPostNote: (e: FormEvent<HTMLFormElement>) => void;
  onUploadFile: () => void;
  onUploadCapturedFiles?: (files: File[]) => void;
  onDownloadFile: (item: DecryptedRoomItemView) => void;
  onCloseWorkspace: () => void;
  onBurnRoom: (roomId: string) => void;
}

export function RoomWorkspacePanel({
  openedRoom,
  noteInput,
  onNoteInputChange,
  selectedFile,
  onSelectedFileChange,
  isRoomBusy,
  onPostNote,
  onUploadFile,
  onUploadCapturedFiles,
  onDownloadFile,
  onCloseWorkspace,
  onBurnRoom,
}: RoomWorkspacePanelProps) {
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  return (
    <Card className="border-accent/40">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-accent">
            Unlocked room · <span className="font-mono text-muted">{openedRoom.roomId}</span>
          </p>
          <CardTitle>{openedRoom.title}</CardTitle>
          {openedRoom.description && (
            <p className="text-xs text-muted">{openedRoom.description}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onCloseWorkspace}
            leftIcon={<LockIcon className="h-3.5 w-3.5" />}
          >
            Lock room
          </Button>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => onBurnRoom(openedRoom.roomId)}
            >
              Close &amp; burn
            </Button>
            <HelpTip
              align="end"
              label="About Close & burn"
              text="Immediately closes this Client Room and permanently deletes all notes and files inside it."
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {openedRoom.items.length === 0 ? (
          <EmptyState
            icon={<MessageSquareLockIcon className="h-5 w-5" />}
            title="No encrypted items posted yet"
            description="Post a host reply note or upload an encrypted file below."
          />
        ) : (
          <div className="space-y-2.5">
            {openedRoom.items.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-canvas p-3.5 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={item.authorRole === "host" ? "accent" : "info"}
                      size="sm"
                    >
                      {item.authorRole}
                    </Badge>
                    <Badge variant="neutral" size="sm">
                      {item.kind}
                    </Badge>
                    <span className="font-mono text-[11px] text-muted">
                      {formatBytes(item.originalSizeBytes)}
                    </span>
                  </div>
                  {item.kind === "note" ? (
                    <p className="whitespace-pre-wrap text-fg">
                      {item.noteText}
                    </p>
                  ) : (
                    <p className="truncate font-mono text-fg">
                      {item.filename}
                    </p>
                  )}
                </div>
                {item.kind === "file" && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isRoomBusy}
                    onClick={() => onDownloadFile(item)}
                    leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                  >
                    Unlock &amp; save
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        <form onSubmit={onPostNote} className="flex flex-wrap items-center gap-2">
          <Input
            type="text"
            value={noteInput}
            onChange={(e) => onNoteInputChange(e.target.value)}
            placeholder="Write encrypted host reply..."
            aria-label="Write encrypted host reply"
            wrapperClassName="min-w-60 flex-1"
            className="text-xs"
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={isRoomBusy || !noteInput.trim()}
          >
            Send Note
          </Button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <input
            type="file"
            aria-label="Select file to encrypt and upload to room"
            onChange={(e) => onSelectedFileChange(e.target.files?.[0] ?? null)}
            className="text-xs text-fg-secondary file:mr-3 file:rounded-md file:border file:border-border file:bg-elevated file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-fg hover:file:border-accent/60"
          />
          <div className="flex flex-wrap items-center gap-2">
            {onUploadCapturedFiles && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isRoomBusy}
                onClick={() => setShowCaptureModal(true)}
              >
                Take photo / scan pages
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isRoomBusy || !selectedFile}
              onClick={onUploadFile}
            >
              Encrypt &amp; Upload File
            </Button>
          </div>
        </div>
      </CardContent>

      {onUploadCapturedFiles && (
        <DocumentCaptureModal
          isOpen={showCaptureModal}
          onClose={() => setShowCaptureModal(false)}
          maxBytes={100 * 1024 * 1024}
          title="Scan pages directly into Client Room"
          onConfirmFiles={(files) => onUploadCapturedFiles(files)}
        />
      )}
    </Card>
  );
}
