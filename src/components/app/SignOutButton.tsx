"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { Button, LogOutIcon } from "@/components/ui";

interface SignOutButtonProps {
  compact?: boolean;
  className?: string;
}

export function SignOutButton({
  compact = false,
  className = "",
}: SignOutButtonProps) {
  const router = useRouter();
  const { lockKeys } = useVaultKey();
  const [isPending, setIsPending] = useState(false);

  async function handleSignOut() {
    setIsPending(true);
    lockKeys();
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Clear local session state and redirect even if logout request fails offline.
    } finally {
      setIsPending(false);
      router.push("/login");
      router.refresh();
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size={compact ? "icon" : "sm"}
      onClick={handleSignOut}
      loading={isPending}
      loadingLabel={compact ? undefined : "Signing out..."}
      leftIcon={!isPending ? <LogOutIcon className="h-3.5 w-3.5" /> : undefined}
      aria-label={compact ? "Sign Out" : undefined}
      title={compact ? "Sign Out" : undefined}
      className={`text-xs font-medium text-fg-secondary hover:text-fg ${className}`}
    >
      {compact ? null : "Sign Out"}
    </Button>
  );
}
