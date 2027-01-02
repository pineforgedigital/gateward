"use client";

import Link from "next/link";
import {
  AlertBanner,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import { MAX_ORG_NAME_LENGTH } from "@/lib/settings/branding";

interface CreateOrgCardProps {
  planTier: PlanTier;
  showPublicPricing?: boolean;
  orgNameInput: string;
  onOrgNameChange: (value: string) => void;
  orgSlugInput: string;
  onOrgSlugChange: (value: string) => void;
  isCreatingOrg: boolean;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
}

export function CreateOrgCard({
  planTier,
  showPublicPricing = false,
  orgNameInput,
  onOrgNameChange,
  orgSlugInput,
  onOrgSlugChange,
  isCreatingOrg,
  onSubmit,
}: CreateOrgCardProps) {
  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Create Organization</CardTitle>
          <CardDescription>
            {showPublicPricing
              ? "Team plan starts with 3 seats (+$9/extra seat per month) and 5 GB transfers."
              : "Team plan includes 3 seats (additional seats available) and 5 GB transfers."}
          </CardDescription>
        </div>
        {planTier !== "team" && (
          <Link
            href="/app/billing"
            className={buttonStyles({ variant: "primary", size: "sm" })}
          >
            Upgrade to Team
          </Link>
        )}
      </CardHeader>

      <CardContent>
        {planTier === "team" ? (
          <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-3">
            <Input
              id="org-name-input"
              label="Organization Name"
              required
              minLength={2}
              maxLength={MAX_ORG_NAME_LENGTH}
              value={orgNameInput}
              onChange={(e) => onOrgNameChange(e.target.value)}
              placeholder="e.g., Pineforge Legal LLP"
            />

            <Input
              id="org-slug-input"
              label="URL Slug (Optional)"
              maxLength={48}
              monospace
              value={orgSlugInput}
              onChange={(e) => onOrgSlugChange(e.target.value)}
              placeholder="pineforge-legal"
            />

            <div className="flex items-end">
              <Button
                type="submit"
                variant="primary"
                fullWidth
                loading={isCreatingOrg}
                disabled={orgNameInput.trim().length < 2}
              >
                {isCreatingOrg ? "Creating..." : "Create Team Org"}
              </Button>
            </div>
          </form>
        ) : (
          <AlertBanner variant="warning">
            Creating new organizations and Team File Requests requires the{" "}
            <strong className="font-semibold text-fg">Team</strong> plan (
            {showPublicPricing
              ? "3 seats included + $9/extra seat, 5 GB transfers"
              : "3 seats included, 5 GB transfers"}
            ). You can still
            accept invitations to join an existing Team organization above.
          </AlertBanner>
        )}
      </CardContent>
    </Card>
  );
}
