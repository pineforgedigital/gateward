"use client";

import { useEffect, useRef, useState } from "react";
import {
  decodeBase64Url,
  decryptChunks,
  decryptMetadata,
  deriveSplitPasswordKeys,
  deriveTransferKeys,
  unwrapMtkForRecipient,
  unwrapPrivateKeyWithKek,
} from "@/lib/crypto";
import type {
  DropboxSummaryItem,
  InboundTransferSummaryItem,
} from "@/lib/dropboxes/validation";
import { formatBytes } from "@/lib/transfers/format";
import { formatRemainingTime } from "@/lib/transfers/status";

const SIZE_OPTIONS = [
  { label: "50 MiB", bytes: 50 * 1024 * 1024 },
  { label: "512 MiB (Default)", bytes: 512 * 1024 * 1024 },
  { label: "2 GiB", bytes: 2 * 1024 * 1024 * 1024 },
] as const;

const TTL_OPTIONS = [
  { label: "24 hours", seconds: 86400 },
  { label: "3 days", seconds: 259200 },
  { label: "7 days (Max)", seconds: 604800 },
] as const;

interface DropboxesConsoleProps {
  initialDropboxes: DropboxSummaryItem[];
  initialInboundTransfers: InboundTransferSummaryItem[];
  accountKeys: {
    kdfSalt: string | null;
    encryptedPrivateKey: string;
  } | null;
  initialNowMs: number;
}

export function DropboxesConsole({
  initialDropboxes,
  initialInboundTransfers,
  accountKeys,
  initialNowMs,
}: DropboxesConsoleProps) {
  const privateKeyRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  const [dropboxes, setDropboxes] =
    useState<DropboxSummaryItem[]>(initialDropboxes);
  const [inboundTransfers, setInboundTransfers] = useState<
    InboundTransferSummaryItem[]
  >(initialInboundTransfers);
  const [nowMs, setNowMs] = useState(initialNowMs);

  // Create dropbox form state
  const [title, setTitle] = useState("");
  const [maxSizeBytes, setMaxSizeBytes] = useState<number>(512 * 1024 * 1024);
  const [maxSubmissions, setMaxSubmissions] = useState<number>(10);
  const [ttlSeconds, setTtlSeconds] = useState<number>(604800);
  const [isCreating, setIsCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Key unlock & decryption state
  const [unlockPassword, setUnlockPassword] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [keysUnlocked, setKeysUnlocked] = useState(false);
  const [decryptingId, setDecryptingId] = useState<string | null>(null);
  const [decryptProgressLabel, setDecryptProgressLabel] = useState<
    string | null
  >(null);
  const [verifiedFileInfo, setVerifiedFileInfo] = useState<{
    transferId: string;
    filename: string;
  } | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);

    const clearPrivateKey = () => {
      if (privateKeyRef.current) {
        privateKeyRef.current.fill(0);
        privateKeyRef.current = null;
      }
    };

    window.addEventListener("pagehide", clearPrivateKey);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", clearPrivateKey);
    };
  }, []);

  async function handleCreateDropbox(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!title.trim() || isCreating) return;

    setIsCreating(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          max_size_bytes: maxSizeBytes,
          max_submissions: maxSubmissions,
          ttl_seconds: ttlSeconds,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        dropbox?: DropboxSummaryItem;
      } | null;

      if (!res.ok || !payload?.dropbox) {
        throw new Error(payload?.error ?? "Failed to create dropbox.");
      }

      setDropboxes((prev) => [payload.dropbox!, ...prev]);
      setTitle("");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to create dropbox.",
      );
    } finally {
      setIsCreating(false);
    }
  }

  async function handleCopyDropboxLink(dropboxId: string) {
    const link = `${window.location.origin}/u/${dropboxId}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(dropboxId);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setErrorMessage(`Copy manually: ${link}`);
    }
  }

  async function handleCloseDropbox(dropboxId: string) {
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/dropboxes/${dropboxId}/close`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to close dropbox.");
      }

      setDropboxes((prev) =>
        prev.map((d) =>
          d.id === dropboxId
            ? { ...d, status: "closed", liveStatus: "closed" }
            : d,
        ),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to close dropbox.",
      );
    }
  }

  async function handleUnlockPrivateKey(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!accountKeys?.kdfSalt || !unlockPassword) return;

    setIsUnlocking(true);
    setErrorMessage(null);
    try {
      const { kek } = await deriveSplitPasswordKeys(
        unlockPassword,
        decodeBase64Url(accountKeys.kdfSalt),
      );
      const privKeyPkcs8 = await unwrapPrivateKeyWithKek(
        decodeBase64Url(accountKeys.encryptedPrivateKey),
        kek,
      );
      privateKeyRef.current = privKeyPkcs8;
      setUnlockPassword("");
      setKeysUnlocked(true);
    } catch {
      setErrorMessage(
        "Could not unlock your private key. Check your account password.",
      );
    } finally {
      setIsUnlocking(false);
    }
  }

  function handleLockKeys() {
    if (privateKeyRef.current) {
      privateKeyRef.current.fill(0);
      privateKeyRef.current = null;
    }
    setKeysUnlocked(false);
  }

  async function handleDecryptSubmission(item: InboundTransferSummaryItem) {
    const privKey = privateKeyRef.current;
    if (!privKey) {
      setErrorMessage("Unlock your identity private key above first.");
      return;
    }

    setDecryptingId(item.id);
    setDecryptProgressLabel("Requesting encrypted inbound payload...");
    setVerifiedFileInfo(null);
    setErrorMessage(null);

    let mtk: Uint8Array | null = null;
    try {
      const res = await fetch(`/api/transfers/${item.id}/decrypt-inbound`, {
        method: "POST",
      });

      if (res.status === 410) {
        setInboundTransfers((prev) =>
          prev.map((t) =>
            t.id === item.id
              ? { ...t, status: "expired", liveStatus: "expired" }
              : t,
          ),
        );
        throw new Error("This inbound submission has expired or been burned.");
      }

      if (!res.ok) {
        throw new Error(`Failed to fetch inbound transfer (HTTP ${res.status}).`);
      }

      const data = (await res.json()) as {
        transfer_uuid: string;
        encrypted_metadata: string;
        ephemeral_public_key: string;
        wrapped_mtk: string;
        chunk_count: number;
        download_urls: string[];
      };

      mtk = await unwrapMtkForRecipient(
        decodeBase64Url(data.wrapped_mtk),
        decodeBase64Url(data.ephemeral_public_key),
        privKey,
        data.transfer_uuid,
      );

      const { metadataKey, payloadKey } = await deriveTransferKeys(
        mtk,
        data.transfer_uuid,
      );

      const metadata = await decryptMetadata(
        decodeBase64Url(data.encrypted_metadata),
        metadataKey,
        data.transfer_uuid,
      );

      async function* fetchEncryptedChunks(): AsyncGenerator<Uint8Array> {
        for (let i = 0; i < data.download_urls.length; i++) {
          const url = data.download_urls[i];
          if (!url) {
            throw new Error(`Missing download URL for chunk ${i}.`);
          }
          setDecryptProgressLabel(
            `Downloading & decrypting chunk ${i + 1} of ${data.download_urls.length}...`,
          );
          const chunkRes = await fetch(url);
          if (!chunkRes.ok) {
            throw new Error(
              `Chunk ${i + 1} download failed (HTTP ${chunkRes.status}).`,
            );
          }
          yield new Uint8Array(await chunkRes.arrayBuffer());
        }
      }

      const parts: Uint8Array<ArrayBuffer>[] = [];
      for await (const part of decryptChunks(fetchEncryptedChunks(), {
        payloadKey,
        transferUuid: data.transfer_uuid,
        expectedChunkCount: metadata.chunkCount,
      })) {
        parts.push(part.plaintext);
      }

      const blob = new Blob(parts, {
        type: metadata.mimeType || "application/octet-stream",
      });
      const objectUrl = URL.createObjectURL(blob);
      const filename = metadata.filename || `inbound-${item.id.slice(0, 8)}`;

      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);

      setInboundTransfers((prev) =>
        prev.map((t) =>
          t.id === item.id
            ? {
                ...t,
                downloadCount: t.downloadCount + 1,
                liveStatus: "viewed",
              }
            : t,
        ),
      );
      setVerifiedFileInfo({ transferId: item.id, filename });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to decrypt inbound submission.",
      );
    } finally {
      if (mtk) {
        mtk.fill(0);
      }
      setDecryptingId(null);
      setDecryptProgressLabel(null);
    }
  }

  async function handleBurnSubmission(transferId: string) {
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/transfers/${transferId}/burn`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to burn submission.");
      }

      setInboundTransfers((prev) =>
        prev.map((t) =>
          t.id === transferId
            ? {
                ...t,
                status: "burned",
                liveStatus: "burned",
                storagePurgedAt: new Date().toISOString(),
              }
            : t,
        ),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to burn submission.",
      );
    }
  }

  return (
    <div className="space-y-8">
      <section className="rounded-lg border border-border bg-surface p-6">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Request a File
        </p>
        <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
          Create Inbound Encrypted Dropbox
        </h1>
        <p className="mt-1 text-xs text-zinc-400">
          Share a <span className="font-mono">/u/[id]</span> link so clients
          can upload files encrypted directly to your X25519 public key without
          creating an account.
        </p>

        <form
          onSubmit={handleCreateDropbox}
          className="mt-5 grid gap-4 border-t border-border pt-5 sm:grid-cols-4"
        >
          <div className="sm:col-span-2">
            <label
              htmlFor="dropbox-title"
              className="block font-mono text-xs text-muted uppercase"
            >
              Neutral Title (shown to uploader)
            </label>
            <input
              id="dropbox-title"
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Q4 Tax Documents"
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="dropbox-size"
              className="block font-mono text-xs text-muted uppercase"
            >
              Max File Size
            </label>
            <select
              id="dropbox-size"
              value={maxSizeBytes}
              onChange={(e) => setMaxSizeBytes(Number(e.target.value))}
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            >
              {SIZE_OPTIONS.map((opt) => (
                <option key={opt.bytes} value={opt.bytes}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="dropbox-ttl"
              className="block font-mono text-xs text-muted uppercase"
            >
              Link Expiration
            </label>
            <select
              id="dropbox-ttl"
              value={ttlSeconds}
              onChange={(e) => setTtlSeconds(Number(e.target.value))}
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            >
              {TTL_OPTIONS.map((opt) => (
                <option key={opt.seconds} value={opt.seconds}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="dropbox-max-subs"
              className="block font-mono text-xs text-muted uppercase"
            >
              Max Submissions
            </label>
            <input
              id="dropbox-max-subs"
              type="number"
              min={1}
              max={100}
              value={maxSubmissions}
              onChange={(e) => setMaxSubmissions(Number(e.target.value))}
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 font-mono text-sm text-zinc-100 focus:border-accent focus:outline-none"
            />
          </div>

          <div className="flex items-end sm:col-span-3 sm:justify-end">
            <button
              type="submit"
              disabled={isCreating || !title.trim()}
              className="rounded-md bg-accent px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-40"
            >
              {isCreating ? "Creating..." : "Create Dropbox Link"}
            </button>
          </div>
        </form>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-danger/40 bg-danger/10 p-3.5 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      <section className="rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-6 py-4">
          <h2 className="text-base font-semibold text-zinc-100">
            Your Dropboxes ({dropboxes.length})
          </h2>
        </div>

        {dropboxes.length === 0 ? (
          <div className="p-8 text-center font-mono text-xs text-muted">
            No dropboxes created yet.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {dropboxes.map((d) => {
              const isFull = d.submissionCount >= d.maxSubmissions;
              const isOpen = d.liveStatus === "active" && !isFull;
              return (
                <div
                  key={d.id}
                  className="flex flex-col gap-4 px-6 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {d.liveStatus === "closed" ? (
                        <span className="rounded border border-danger/40 bg-danger/10 px-2 py-0.5 font-mono text-[11px] text-danger uppercase">
                          Closed
                        </span>
                      ) : d.liveStatus === "expired" ? (
                        <span className="rounded border border-border bg-elevated px-2 py-0.5 font-mono text-[11px] text-muted uppercase">
                          Expired
                        </span>
                      ) : isFull ? (
                        <span className="rounded border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[11px] text-warning uppercase">
                          Full
                        </span>
                      ) : (
                        <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent uppercase">
                          Active
                        </span>
                      )}
                      <span className="text-sm font-medium text-zinc-100">
                        {d.title}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-muted">
                      <span>ID: {d.id}</span>
                      <span>
                        Submissions: {d.submissionCount}/{d.maxSubmissions}
                      </span>
                      <span>Max: {formatBytes(d.maxSizeBytes)}</span>
                      <span>
                        {d.liveStatus === "active"
                          ? formatRemainingTime(d.expiresAt, nowMs)
                          : d.liveStatus}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyDropboxLink(d.id)}
                      className="rounded border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-accent/60 hover:text-accent"
                    >
                      {copiedId === d.id ? "Copied Link" : "Copy /u/ Link"}
                    </button>
                    {isOpen && (
                      <button
                        type="button"
                        onClick={() => handleCloseDropbox(d.id)}
                        className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger/20"
                      >
                        Close
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Client Deliveries
            </p>
            <h2 className="mt-1 text-base font-semibold text-zinc-100">
              Inbound Submissions ({inboundTransfers.length})
            </h2>
          </div>

          {keysUnlocked ? (
            <div className="flex items-center gap-3">
              <span className="rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-xs text-accent">
                IDENTITY KEY UNLOCKED IN RAM
              </span>
              <button
                type="button"
                onClick={handleLockKeys}
                className="rounded border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500"
              >
                Lock Keys
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleUnlockPrivateKey}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="password"
                required
                value={unlockPassword}
                onChange={(e) => setUnlockPassword(e.target.value)}
                placeholder="Account password to unlock X25519 key"
                className="w-64 rounded border border-border bg-canvas px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                disabled={isUnlocking || !accountKeys?.kdfSalt}
                className="rounded bg-accent px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {isUnlocking ? "Unlocking..." : "Unlock Private Key"}
              </button>
            </form>
          )}
        </div>

        {decryptProgressLabel && (
          <div className="mt-4 rounded border border-accent/30 bg-accent/10 px-4 py-2.5 font-mono text-xs text-accent">
            {decryptProgressLabel}
          </div>
        )}

        {verifiedFileInfo && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded border border-accent/40 bg-accent/10 px-4 py-3 text-xs">
            <span className="font-mono text-accent">
              AES-256-GCM integrity verified · {verifiedFileInfo.filename}
            </span>
          </div>
        )}

        {inboundTransfers.length === 0 ? (
          <div className="py-8 text-center font-mono text-xs text-muted">
            No inbound submissions received yet.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-border">
            {inboundTransfers.map((item) => {
              const isAvailable =
                item.liveStatus === "active" || item.liveStatus === "viewed";
              const isDecrypting = decryptingId === item.id;

              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] uppercase ${
                          item.liveStatus === "burned"
                            ? "border-danger/40 bg-danger/10 text-danger"
                            : item.liveStatus === "expired"
                              ? "border-border bg-elevated text-muted"
                              : "border-accent/40 bg-accent/10 text-accent"
                        }`}
                      >
                        {item.liveStatus}
                      </span>
                      <span className="text-sm font-medium text-zinc-100">
                        {item.dropboxTitle ?? "Dropbox submission"}
                      </span>
                      <span className="font-mono text-xs text-muted">
                        {item.id}
                      </span>
                    </div>
                    <p className="font-mono text-xs text-muted">
                      {formatBytes(item.totalSizeBytes)} · {item.chunkCount}{" "}
                      {item.chunkCount === 1 ? "chunk" : "chunks"} · Downloads:{" "}
                      {item.downloadCount} ·{" "}
                      {isAvailable
                        ? formatRemainingTime(item.expiresAt, nowMs)
                        : item.storagePurgedAt
                          ? "Storage purged"
                          : item.liveStatus}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {isAvailable && (
                      <>
                        <button
                          type="button"
                          disabled={!keysUnlocked || isDecrypting}
                          onClick={() => handleDecryptSubmission(item)}
                          className="rounded bg-accent px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {isDecrypting
                            ? "Decrypting..."
                            : "Decrypt & Download"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBurnSubmission(item.id)}
                          className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/20"
                        >
                          Revoke / Burn
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
