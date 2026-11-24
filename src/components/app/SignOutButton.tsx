"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";

export function SignOutButton() {
  const router = useRouter();
  const { lockKeys } = useVaultKey();
  const [isPending, setIsPending] = useState(false);

  async function handleSignOut() {
    setIsPending(true);
    lockKeys();
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleSignOut}
      disabled={isPending}
      className="rounded border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:text-zinc-50 disabled:opacity-50"
    >
      {isPending ? "Signing out..." : "Sign Out"}
    </button>
  );
}
