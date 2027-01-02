"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { redirectIfOperatorUnlockRequired } from "@/components/operator/operator-fetch";
import { OperatorStepUpModal } from "@/components/operator/OperatorStepUpModal";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  Input,
  Modal,
  SectionHeader,
  Select,
  useToast,
} from "@/components/ui";
import type {
  OperatorAccessCodesListResult,
  OperatorAccessCodeSummary,
} from "@/lib/operator/access-codes";
import { formatShortTimestamp } from "@/lib/operator/format";

interface OperatorAccessCodesConsoleProps {
  initialData: OperatorAccessCodesListResult;
}

type PendingStepUpAction =
  | { kind: "create" }
  | { kind: "revoke"; code: OperatorAccessCodeSummary };

function makeClientCode(prefix = "GW"): string {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return `${prefix}-${hex}`;
}

function getCodeStatus(
  item: OperatorAccessCodeSummary,
  nowMs: number,
): { label: string; variant: "success" | "warning" | "danger" | "neutral" } {
  if (item.revoked_at) {
    return { label: "Revoked", variant: "danger" };
  }
  if (item.expires_at && Date.parse(item.expires_at) <= nowMs) {
    return { label: "Expired", variant: "warning" };
  }
  if (item.redemption_count >= item.max_redemptions) {
    return { label: "Limit reached", variant: "neutral" };
  }
  return { label: "Active", variant: "success" };
}

export function OperatorAccessCodesConsole({
  initialData,
}: OperatorAccessCodesConsoleProps) {
  const router = useRouter();
  const toast = useToast();

  const [data, setData] = useState<OperatorAccessCodesListResult>(initialData);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Create form state
  const [codeValue, setCodeValue] = useState("");
  const [labelValue, setLabelValue] = useState("");
  const [planTier, setPlanTier] = useState<"pro" | "team">("team");
  const [durationDays, setDurationDays] = useState("90");
  const [maxRedemptions, setMaxRedemptions] = useState("10");
  const [expiresLocal, setExpiresLocal] = useState("");
  const [creating, setCreating] = useState(false);

  // Revoke modal + step-up state
  const [revokeTarget, setRevokeTarget] =
    useState<OperatorAccessCodeSummary | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingStepUp, setPendingStepUp] =
    useState<PendingStepUpAction | null>(null);

  async function refreshCodes() {
    setLoading(true);
    try {
      const res = await fetch("/api/operator/codes", { cache: "no-store" });
      const payload = (await res.json().catch(() => null)) as
        | (OperatorAccessCodesListResult & {
            ok?: boolean;
            code?: string;
            error?: string;
          })
        | null;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/codes")
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to load access codes.");
      }
      setData(payload);
      setNowMs(Date.now());
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to refresh access codes.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function submitCreateCode() {
    setErrorBanner(null);
    setCreating(true);
    try {
      let expiresIso: string | null = null;
      if (expiresLocal.trim()) {
        const parsed = new Date(expiresLocal.trim());
        if (Number.isNaN(parsed.getTime())) {
          throw new Error("Invalid code expiration date.");
        }
        expiresIso = parsed.toISOString();
      }

      const res = await fetch("/api/operator/codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: codeValue,
          label: labelValue,
          plan_tier: planTier,
          duration_days: Number.parseInt(durationDays, 10),
          max_redemptions: Number.parseInt(maxRedemptions, 10),
          expires_at: expiresIso,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: OperatorAccessCodeSummary | string;
        error?: string;
      } | null;

      if (
        redirectIfOperatorUnlockRequired(
          res,
          payload && typeof payload.code === "string"
            ? { code: payload.code }
            : null,
          router,
          "/operator/codes",
        )
      ) {
        return;
      }

      if (
        res.status === 403 &&
        payload &&
        typeof payload.code === "string" &&
        payload.code === "STEP_UP_REQUIRED"
      ) {
        setPendingStepUp({ kind: "create" });
        setStepUpOpen(true);
        return;
      }

      if (!res.ok || !payload?.ok || typeof payload.code === "string") {
        throw new Error(payload?.error ?? "Unable to create access code.");
      }

      toast.success(
        "Access code created",
        `${payload.code?.code ?? codeValue.trim()} is active for ${durationDays} days.`,
      );
      setCodeValue("");
      setLabelValue("");
      setExpiresLocal("");
      await refreshCodes();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to create access code.";
      setErrorBanner(msg);
      toast.error("Create failed", msg);
    } finally {
      setCreating(false);
    }
  }

  async function executeRevokeCode(item: OperatorAccessCodeSummary) {
    setRevoking(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/operator/codes/${encodeURIComponent(item.id)}/revoke`,
        { method: "POST" },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string | OperatorAccessCodeSummary;
        error?: string;
      } | null;

      if (
        redirectIfOperatorUnlockRequired(
          res,
          payload && typeof payload.code === "string"
            ? { code: payload.code }
            : null,
          router,
          "/operator/codes",
        )
      ) {
        return;
      }

      if (
        res.status === 403 &&
        payload &&
        typeof payload.code === "string" &&
        payload.code === "STEP_UP_REQUIRED"
      ) {
        setRevokeTarget(null);
        setPendingStepUp({ kind: "revoke", code: item });
        setStepUpOpen(true);
        return;
      }

      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to revoke access code.");
      }

      toast.info("Access code revoked", `${item.code} can no longer be redeemed.`);
      setRevokeTarget(null);
      await refreshCodes();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to revoke access code.";
      setErrorBanner(msg);
      toast.error("Revoke failed", msg);
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Tenants & Resources"
        title="Partner & Trial Access Codes"
        description="Issue shareable Pro or Team trial codes (for example for CPA tax season testers or partner firms). Users can redeem codes anytime in Billing."
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => void refreshCodes()}
          >
            Refresh
          </Button>
        }
      />

      {data.migration_required && (
        <AlertBanner
          variant="warning"
          title="Database migration 0046 required"
        >
          Run <code>migrations/0046_sentinel_feedback_and_access_codes.sql</code>{" "}
          in Supabase or <code>npm run db:migrate</code> to enable partner and
          trial access codes.
        </AlertBanner>
      )}

      {errorBanner && (
        <AlertBanner
          variant="danger"
          onDismiss={() => setErrorBanner(null)}
        >
          {errorBanner}
        </AlertBanner>
      )}

      {/* Create Code Form */}
      <Card>
        <CardHeader>
          <CardTitle>Create access code</CardTitle>
          <CardDescription>
            Each redemption grants a timed account entitlement override and is
            recorded in the governance audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitCreateCode();
            }}
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Input
                  label="Access code"
                  type="text"
                  required
                  maxLength={32}
                  value={codeValue}
                  onChange={(e) => setCodeValue(e.target.value)}
                  placeholder="TAXSEASON-2027"
                />
                <button
                  type="button"
                  onClick={() => setCodeValue(makeClientCode("BETA"))}
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Generate random code
                </button>
              </div>
              <Input
                label="Campaign / firm label"
                type="text"
                required
                maxLength={120}
                value={labelValue}
                onChange={(e) => setLabelValue(e.target.value)}
                placeholder="Local CPA Tax Season Pilot"
              />
              <Select
                label="Plan granted"
                value={planTier}
                onChange={(e) =>
                  setPlanTier(e.target.value === "pro" ? "pro" : "team")
                }
              >
                <option value="team">Team (3 seats, BYOS &amp; org rules)</option>
                <option value="pro">Pro (solo firm unlimited limits)</option>
              </Select>
              <Input
                label="Trial duration (days)"
                type="number"
                required
                min={1}
                max={365}
                value={durationDays}
                onChange={(e) => setDurationDays(e.target.value)}
              />
              <Input
                label="Max redemptions"
                type="number"
                required
                min={1}
                max={10000}
                value={maxRedemptions}
                onChange={(e) => setMaxRedemptions(e.target.value)}
              />
              <Input
                label="Code expires (optional)"
                type="datetime-local"
                value={expiresLocal}
                onChange={(e) => setExpiresLocal(e.target.value)}
              />
            </div>

            <div className="flex justify-end border-t border-border pt-4">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={creating}
                disabled={data.migration_required}
                className="w-full sm:w-auto"
              >
                Create access code
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Active & Past Codes */}
      <Card>
        <CardHeader>
          <CardTitle>Issued access codes</CardTitle>
          <CardDescription>
            {data.codes.length} code{data.codes.length === 1 ? "" : "s"} created.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.codes.length === 0 ? (
            <p className="py-4 text-xs text-muted">
              No partner or trial access codes have been created yet.
            </p>
          ) : (
            <div className="space-y-3">
              {data.codes.map((item) => {
                const status = getCodeStatus(item, nowMs);
                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 rounded-xl border border-border bg-canvas p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-xs font-semibold text-fg">
                          {item.code}
                        </code>
                        <Badge variant={status.variant} size="sm">
                          {status.label}
                        </Badge>
                        <Badge variant="accent" size="sm">
                          {item.plan_tier === "team" ? "Team" : "Pro"} ·{" "}
                          {item.duration_days}d
                        </Badge>
                      </div>
                      <p className="text-sm font-medium text-fg">
                        {item.label}
                      </p>
                      <p className="text-xs text-muted">
                        Redeemed {item.redemption_count} /{" "}
                        {item.max_redemptions} · Created{" "}
                        {formatShortTimestamp(item.created_at)}
                        {item.expires_at
                          ? ` · Code expires ${formatShortTimestamp(item.expires_at)}`
                          : ""}
                      </p>
                      {item.redemptions && item.redemptions.length > 0 && (
                        <details className="pt-1">
                          <summary className="cursor-pointer text-xs font-medium text-accent hover:underline">
                            View {item.redemptions.length} redeemer
                            {item.redemptions.length === 1 ? "" : "s"}
                          </summary>
                          <ul className="mt-2 space-y-1 rounded-lg border border-border bg-surface p-2.5 text-xs">
                            {item.redemptions.map((red) => (
                              <li
                                key={`${item.id}-${red.user_id}`}
                                className="flex flex-wrap items-center justify-between gap-2"
                              >
                                <Link
                                  href={`/operator/users?q=${encodeURIComponent(red.email)}`}
                                  className="font-medium text-accent underline hover:text-accent-hover"
                                >
                                  {red.email}
                                </Link>
                                <span className="text-muted">
                                  {formatShortTimestamp(red.redeemed_at)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                      <CopyButton
                        value={item.code}
                        label="Copy code"
                        copiedLabel="Copied"
                        size="sm"
                      />
                      {!item.revoked_at && (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => setRevokeTarget(item)}
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Revoke Confirmation Modal */}
      <Modal
        isOpen={Boolean(revokeTarget)}
        onClose={() => {
          if (!revoking) setRevokeTarget(null);
        }}
        eyebrow="Revoke Access Code"
        title="Revoke this access code?"
        description="Existing users who already redeemed this code keep their current expiration, but no new redemptions will succeed."
        preventClose={revoking}
      >
        {revokeTarget && (
          <div className="space-y-4">
            <p className="text-xs text-fg-secondary">
              Code <code className="font-mono font-semibold text-fg">{revokeTarget.code}</code> ({revokeTarget.label})
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={revoking}
                onClick={() => setRevokeTarget(null)}
                className="w-full sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={revoking}
                onClick={() => void executeRevokeCode(revokeTarget)}
                className="w-full sm:w-auto"
              >
                Revoke code
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Step-Up Re-Auth Modal */}
      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => {
          setStepUpOpen(false);
          setPendingStepUp(null);
        }}
        actionDescription="Confirm your operator identity to create or revoke partner access codes."
        onVerified={async () => {
          setStepUpOpen(false);
          const action = pendingStepUp;
          setPendingStepUp(null);
          if (action?.kind === "create") {
            await submitCreateCode();
          } else if (action?.kind === "revoke") {
            await executeRevokeCode(action.code);
          }
        }}
      />
    </div>
  );
}
