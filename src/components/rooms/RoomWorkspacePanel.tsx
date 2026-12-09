"use client";

import { useState, type FormEvent } from "react";
import { DocumentCaptureModal } from "@/components/shared/DocumentCaptureModal";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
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
  Modal,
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
  readonly guestUploadsPaused: boolean;
  readonly pinRequired: boolean;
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
  onToggleGuestUploadsPaused?: (roomId: string, paused: boolean) => void;
  onRotateRoomPin?: (roomId: string, newPin: string) => Promise<void>;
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
  onToggleGuestUploadsPaused,
  onRotateRoomPin,
  onCloseWorkspace,
  onBurnRoom,
}: RoomWorkspacePanelProps) {
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [newPinDraft, setNewPinDraft] = useState("");
  const [rotatingPin, setRotatingPin] = useState(false);

  async function handleSubmitPinRotation(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!onRotateRoomPin || newPinDraft.trim().length < 6 || rotatingPin) return;
    setRotatingPin(true);
    try {
      await onRotateRoomPin(openedRoom.roomId, newPinDraft.trim());
      setNewPinDraft("");
      setPinModalOpen(false);
    } finally {
      setRotatingPin(false);
    }
  }

  return (
    <Card className="border-accent/40">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-medium text-accent">
              Unlocked room · <span className="font-mono text-muted">{openedRoom.roomId}</span>
            </p>
            {openedRoom.guestUploadsPaused && (
              <Badge variant="warning" size="sm">
                Guest uploads paused
              </Badge>
            )}
          </div>
          <CardTitle>{openedRoom.title}</CardTitle>
          {openedRoom.description && (
            <p className="text-xs text-muted">{openedRoom.description}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onToggleGuestUploadsPaused && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isRoomBusy}
              onClick={() =>
                onToggleGuestUploadsPaused(
                  openedRoom.roomId,
                  !openedRoom.guestUploadsPaused,
                )
              }
            >
              {openedRoom.guestUploadsPaused
                ? "Resume guest uploads"
                : "Pause guest uploads"}
            </Button>
          )}
          {onRotateRoomPin && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRoomBusy}
              onClick={() => {
                setNewPinDraft("");
                setPinModalOpen(true);
              }}
            >
              {openedRoom.pinRequired ? "Rotate passcode" : "Require passcode"}
            </Button>
          )}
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
                className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3.5 text-xs ${
                  item.authorRole === "host"
                    ? "border-accent/25 bg-accent-soft/25"
                    : "border-warm-border bg-warm-canvas"
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={item.authorRole === "host" ? "accent" : "sage"}
                      size="sm"
                    >
                      {item.authorRole === "host" ? "Host" : "Guest"}
                    </Badge>
                    <Badge variant="neutral" size="sm">
                      {item.kind === "file" ? "File" : "Note"}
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

        <div className="space-y-3 border-t border-border pt-4">
          <MultiFileDropzone
            inputId={`room-upload-${openedRoom.roomId}`}
            files={selectedFile ? [selectedFile] : []}
            maxTotalBytes={100 * 1024 * 1024}
            maxFiles={1}
            disabled={isRoomBusy}
            onChange={(nextFiles) =>
              onSelectedFileChange(nextFiles[nextFiles.length - 1] ?? null)
            }
            caption="Select or drop a file to encrypt before adding it to this Client Room."
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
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
              variant="primary"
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

      {onRotateRoomPin && (
        <Modal
          isOpen={pinModalOpen}
          onClose={() => {
            if (!rotatingPin) setPinModalOpen(false);
          }}
          eyebrow="Zero-Knowledge Room Passcode"
          title={
            openedRoom.pinRequired
              ? "Rotate guest room passcode"
              : "Set guest room passcode"
          }
          description="Immediately invalidates active guest tokens and replaces the room passcode without re-encrypting existing notes or files."
          preventClose={rotatingPin}
        >
          <form
            onSubmit={(e) => void handleSubmitPinRotation(e)}
            className="space-y-4"
          >
            <Input
              id={`rotate-room-pin-${openedRoom.roomId}`}
              label="New passcode (6+ characters)"
              type="password"
              required
              minLength={6}
              maxLength={64}
              value={newPinDraft}
              onChange={(e) => setNewPinDraft(e.target.value)}
              placeholder="Enter 6+ character passcode"
              error={
                newPinDraft.length > 0 && newPinDraft.trim().length < 6
                  ? "Passcode must be at least 6 characters."
                  : undefined
              }
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={rotatingPin}
                onClick={() => setPinModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={rotatingPin}
                loadingLabel="Rotating passcode..."
                disabled={rotatingPin || newPinDraft.trim().length < 6}
              >
                Save new passcode
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </Card>
  );
}
