"use client";

import { useEffect, useState } from "react";

interface VaultUnlockModalProps {
  isOpen: boolean;
  canUnlock: boolean;
  onUnlock: (password: string) => Promise<void>;
  onClose: () => void;
}

export function VaultUnlockModal({
  isOpen,
  canUnlock,
  onUnlock,
  onClose,
}: VaultUnlockModalProps) {
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPassword("");
        setErrorMessage(null);
        onClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  function handleDismiss() {
    if (isSubmitting) return;
    setPassword("");
    setErrorMessage(null);
    onClose();
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || isSubmitting || !canUnlock) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await onUnlock(password);
      setPassword("");
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Could not unlock vault keys. Check your account password.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-unlock-title"
      onClick={handleDismiss}
    >
      <div
        className="w-full max-w-md rounded-lg border border-border bg-surface p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Client-Side Key Vault
            </p>
            <h2
              id="vault-unlock-title"
              className="mt-1 text-lg font-semibold text-zinc-50"
            >
              Unlock Identity &amp; Label Keys
            </h2>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            className="rounded border border-border bg-elevated px-2.5 py-1 font-mono text-xs text-muted hover:text-zinc-100"
          >
            Esc
          </button>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-zinc-400">
          Enter your Gateward account password to unwrap your KEK and X25519
          identity key locally in browser RAM. Keys are never transmitted or
          stored in browser storage and clear automatically on page exit or lock.
        </p>

        {!canUnlock ? (
          <div className="mt-4 rounded border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
            This account does not currently have a password-wrapped key slot
            configured for local unlock.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="vault-unlock-password"
                className="block font-mono text-xs text-muted uppercase"
              >
                Account Password
              </label>
              <input
                id="vault-unlock-password"
                type="password"
                required
                autoFocus
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password to unwrap keys in RAM"
                className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
            </div>

            {errorMessage && (
              <p className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                {errorMessage}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleDismiss}
                disabled={isSubmitting}
                className="rounded-md border border-border bg-elevated px-3.5 py-2 text-xs font-medium text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || password.length === 0}
                className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isSubmitting ? "Deriving KEK..." : "Unlock Vault in RAM"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
