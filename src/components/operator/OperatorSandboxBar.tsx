"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { OperatorStepUpModal } from "@/components/operator/OperatorStepUpModal";
import { Badge, Button, EyeIcon, useToast } from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import type { SandboxDraftSettings } from "@/lib/operator/settings";

interface OperatorSandboxBarProps {
  draftSettings: SandboxDraftSettings;
  previewPlanTier: PlanTier | null;
  expiresAt: string;
  serverTime: string;
}

export function OperatorSandboxBar({
  draftSettings,
  previewPlanTier,
  expiresAt,
  serverTime,
}: OperatorSandboxBarProps) {
  const router = useRouter();
  const toast = useToast();
  const [exiting, setExiting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [referenceMs, setReferenceMs] = useState<number>(() => {
    const parsed = Date.parse(serverTime);
    return Number.isFinite(parsed) ? parsed : 0;
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      setReferenceMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const expiresMs = Date.parse(expiresAt);
  const minutesLeft =
    Number.isFinite(expiresMs) && expiresMs > referenceMs
      ? Math.ceil((expiresMs - referenceMs) / 60_000)
      : 0;

  const activeChips: string[] = [];
  if (previewPlanTier) activeChips.push(`Plan: ${previewPlanTier}`);
  if (draftSettings.announcement_banner) activeChips.push("Banner");
  if (draftSettings.signups_paused) activeChips.push("Signups paused");
  if (draftSettings.guest_uploads_paused) {
    activeChips.push("Guest uploads paused");
  }
  if (draftSettings.maintenance_mode) activeChips.push("Maintenance preview");

  async function handleExitSandbox() {
    setExiting(true);
    try {
      const res = await fetch("/api/operator/sandbox", { method: "DELETE" });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(payload?.error ?? "Unable to exit sandbox preview.");
      }
      toast.success("Exited Sandbox Preview", "Live site settings restored.");
      router.refresh();
    } catch (err) {
      toast.error(
        "Unable to exit sandbox",
        err instanceof Error ? err.message : "Failed to restore live settings.",
      );
    } finally {
      setExiting(false);
    }
  }

  async function handlePublishToLive() {
    setPublishing(true);
    try {
      const res = await fetch("/api/operator/sandbox/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        error?: string;
      } | null;

      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setStepUpOpen(true);
        return;
      }
      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator%2Fsandbox");
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to publish sandbox.");
      }

      toast.success(
        "Sandbox published to live settings",
        "Site-wide settings updated.",
      );
      router.refresh();
    } catch (err) {
      toast.error(
        "Publish failed",
        err instanceof Error ? err.message : "Unable to publish sandbox.",
      );
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div
      role="region"
      aria-label="Operator Sandbox Preview Bar"
      className="w-full border-b border-warning/40 bg-warning-soft px-4 py-2 text-xs text-fg"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="warning">
            <span className="inline-flex items-center gap-1">
              <EyeIcon className="h-3 w-3" />
              SANDBOX PREVIEW — Only visible to you
            </span>
          </Badge>
          {activeChips.map((chip) => (
            <Badge key={chip} variant="neutral">
              {chip}
            </Badge>
          ))}
          {minutesLeft > 0 && (
            <span className="text-muted">({minutesLeft}m remaining)</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/operator/sandbox"
            className="font-medium text-accent hover:underline"
          >
            Edit Sandbox
          </Link>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            loading={publishing}
            disabled={publishing || exiting}
            onClick={() => void handlePublishToLive()}
          >
            Publish to Live
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            loading={exiting}
            disabled={publishing || exiting}
            onClick={() => void handleExitSandbox()}
          >
            Exit Sandbox
          </Button>
        </div>
      </div>

      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => setStepUpOpen(false)}
        actionDescription="Confirm your operator identity before publishing Maintenance Mode from Sandbox to live traffic."
        onVerified={async () => {
          setStepUpOpen(false);
          await handlePublishToLive();
        }}
      />
    </div>
  );
}
