"use client";

import { useState, type FormEvent } from "react";
import { DocumentCaptureModal } from "@/components/shared/DocumentCaptureModal";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import { useUnsavedChangesGuard } from "@/components/shared/useUnsavedChangesGuard";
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
  SendIcon,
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
  readonly maxTotalBytes: number;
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
  onDownloadAllFilesZip?: () => void;
  zipProgressLabel?: string | null;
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
  onDownloadAllFilesZip,
  zipProgressLabel = null,
  onToggleGuestUploadsPaused,
  onRotateRoomPin,
  onCloseWorkspace,
  onBurnRoom,
}: RoomWorkspacePanelProps) {
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [newPinDraft, setNewPinDraft] = useState("");
  const [rotatingPin, setRotatingPin] = useState(false);

  useUnsavedChangesGuard(
    !isRoomBusy && (noteInput.trim().length > 0 || selectedFile !== null),
  );

  async function handleSubmitPinRotation(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!onRotateRoomPin || newPinDraft.trim().length < 6 || rotatingPin) return;
    setRotatingPin(true);
    try {
      await onRotateRoomPin(openedRoom.roomId, newPinDraft.trim());
      setNewPinDraft("");
      setPinModalOpen(false);
    } catch {
      // RoomsConsole displays the actionable error banner; keep modal open for retry.
    } finally {
      setRotatingPin(false);
    }
  }

  const fileItems = openedRoom.items.filter((item) => item.kind === "file");

  return (
    <Card className="min-w-0 border-border gw-shadow-card">
      <CardHeader className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent" size="sm" dot>
              Open room
            </Badge>
            <span className="font-mono text-[11px] text-muted">
              {openedRoom.roomId.slice(0, 8)}
            </span>
            {openedRoom.pinRequired && (
              <Badge variant="neutral" size="sm">
                Passcode required
              </Badge>
            )}
            {openedRoom.guestUploadsPaused && (
              <Badge variant="warning" size="sm">
                Guest uploads paused
              </Badge>
            )}
          </div>
          <CardTitle className="break-words">{openedRoom.title}</CardTitle>
          {openedRoom.description && (
            <p className="text-xs leading-relaxed text-fg-secondary">
              {openedRoom.description}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-canvas p-1.5">
          {fileItems.length > 0 && onDownloadAllFilesZip && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={Boolean(zipProgressLabel)}
              loadingLabel={zipProgressLabel ?? "Packaging ZIP..."}
              disabled={isRoomBusy}
              onClick={onDownloadAllFilesZip}
              leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
            >
              Download all as ZIP ({fileItems.length})
            </Button>
          )}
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
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onCloseWorkspace}
              leftIcon={<LockIcon className="h-3.5 w-3.5" />}
            >
              Lock room
            </Button>
            <HelpTip
              align="end"
              title="Lock room"
              label="About locking a room"
              text="Closes this room on your screen and clears the unlocked messages from browser memory without deleting the room for your client."
            />
          </div>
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
              title="Close & burn"
              label="About Close & burn"
              text="Permanently closes this Client Room for both sides and deletes every note and file inside it."
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="rounded-xl border border-border bg-canvas p-3.5 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
            <p className="text-xs font-semibold text-fg-secondary">
              Encrypted conversation ({openedRoom.items.length}{" "}
              {openedRoom.items.length === 1 ? "item" : "items"})
            </p>
            <span className="text-[11px] text-muted">
              Host replies align right · Client items align left
            </span>
          </div>

          {openedRoom.items.length === 0 ? (
            <EmptyState
              icon={<MessageSquareLockIcon className="h-5 w-5" />}
              title="No encrypted items posted yet"
              description="Post a reply note or upload a file below to start the conversation."
            />
          ) : (
            <div className="space-y-3">
              {openedRoom.items.map((item) => {
                const isHost = item.authorRole === "host";
                return (
                  <div
                    key={item.id}
                    className={`flex flex-col ${isHost ? "items-end" : "items-start"}`}
                  >
                    <div
                      className={`w-full max-w-full rounded-xl border p-3.5 text-xs shadow-2xs sm:max-w-[85%] ${
                        isHost
                          ? "border-accent/25 bg-accent-soft/45"
                          : "border-border bg-surface"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant={isHost ? "accent" : "info"}
                            size="sm"
                          >
                            {isHost ? "You (Host)" : "Client"}
                          </Badge>
                          <span className="text-[11px] text-muted">
                            {item.kind === "file" ? "File" : "Note"} ·{" "}
                            {formatBytes(item.originalSizeBytes)}
                          </span>
                        </div>
                        <span className="text-[11px] tabular-nums text-muted">
                          {new Date(item.createdAt).toLocaleTimeString([], {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>

                      {item.kind === "note" ? (
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-fg">
                          {item.noteText}
                        </p>
                      ) : (
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface/90 px-3 py-2.5">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="break-all font-mono text-xs font-medium text-fg">
                              {item.filename}
                            </p>
                            <p className="text-[11px] text-muted">
                              {formatBytes(item.originalSizeBytes)}
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="w-full sm:w-auto"
                            disabled={isRoomBusy}
                            onClick={() => onDownloadFile(item)}
                            leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                          >
                            Unlock &amp; save
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-4 rounded-xl border border-border bg-surface p-4">
          <form
            onSubmit={onPostNote}
            className="flex flex-col gap-2 sm:flex-row sm:items-center"
          >
            <Input
              type="text"
              value={noteInput}
              onChange={(e) => onNoteInputChange(e.target.value)}
              placeholder="Write an encrypted reply for your client..."
              aria-label="Write encrypted host reply"
              wrapperClassName="min-w-0 flex-1"
              className="text-sm"
            />
            <Button
              type="submit"
              variant="primary"
              size="md"
              className="w-full sm:w-auto"
              disabled={isRoomBusy || !noteInput.trim()}
              leftIcon={<SendIcon className="h-3.5 w-3.5" />}
            >
              Send Note
            </Button>
          </form>

          <div className="space-y-3 border-t border-border pt-4">
            <MultiFileDropzone
              inputId={`room-upload-${openedRoom.roomId}`}
              files={selectedFile ? [selectedFile] : []}
              maxTotalBytes={openedRoom.maxTotalBytes}
              maxFiles={1}
              disabled={isRoomBusy}
              onChange={(nextFiles) =>
                onSelectedFileChange(nextFiles[nextFiles.length - 1] ?? null)
              }
              caption="Select or drop a file to encrypt in your browser before adding it to this room."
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
        </div>
      </CardContent>

      {onUploadCapturedFiles && (
        <DocumentCaptureModal
          isOpen={showCaptureModal}
          onClose={() => setShowCaptureModal(false)}
          maxBytes={Math.min(openedRoom.maxTotalBytes, 100 * 1024 * 1024)}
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
