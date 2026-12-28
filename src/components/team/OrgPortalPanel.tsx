"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Checkbox,
  HelpTip,
  Input,
  Textarea,
} from "@/components/ui";
import {
  MAX_PORTAL_DESCRIPTION_CHARS,
  MAX_PORTAL_HEADLINE_CHARS,
} from "@/lib/orgs/portal-shared";
import type { OrganizationSummary } from "@/lib/orgs/validation";

interface OrgPortalPanelProps {
  readonly organization: OrganizationSummary;
  readonly canEdit: boolean;
  readonly onSaved: (patch: {
    portalEnabled: boolean;
    portalSlug: string | null;
    portalHeadline: string | null;
    portalDescription: string | null;
  }) => void;
}

export function OrgPortalPanel({
  organization,
  canEdit,
  onSaved,
}: OrgPortalPanelProps) {
  const [enabled, setEnabled] = useState(organization.portalEnabled);
  const [slug, setSlug] = useState(
    organization.portalSlug ?? organization.slug,
  );
  const [headline, setHeadline] = useState(organization.portalHeadline ?? "");
  const [description, setDescription] = useState(
    organization.portalDescription ?? "",
  );
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canEdit || isSaving) return;
    setIsSaving(true);
    setErrorMsg(null);
    setNoticeMsg(null);

    try {
      const res = await fetch(`/api/orgs/${organization.id}/portal`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portal_enabled: enabled,
          portal_slug: slug.trim().toLowerCase() || null,
          portal_headline: headline.trim() || null,
          portal_description: description.trim() || null,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        portal?: {
          portal_enabled: boolean;
          portal_slug: string | null;
          portal_headline: string | null;
          portal_description: string | null;
        };
      } | null;

      if (!res.ok || !data?.portal) {
        throw new Error(data?.error ?? "Failed to update Firm Portal.");
      }

      onSaved({
        portalEnabled: data.portal.portal_enabled,
        portalSlug: data.portal.portal_slug,
        portalHeadline: data.portal.portal_headline,
        portalDescription: data.portal.portal_description,
      });
      setNoticeMsg(
        data.portal.portal_enabled
          ? `Firm Portal enabled at /p/${data.portal.portal_slug}.`
          : "Firm Portal disabled cleanly.",
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save Firm Portal.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold text-fg">
              Branded Firm Portal Home
            </h3>
            <HelpTip
              title="Firm Portal"
              label="About Firm Portal"
              text="Gives clients one clean, branded page listing your public File Requests so they can pick what to upload without logging in or searching for links."
            />
          </div>
          <p className="text-xs text-muted">
            Create one branded page at{" "}
            <span className="font-mono text-fg">/p/your-firm</span> (or on your
            custom web address) where clients can choose from your public File
            Requests without logging in.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={organization.portalEnabled ? "accent" : "neutral"}>
            {organization.portalEnabled ? "Live" : "Disabled"}
          </Badge>
          {organization.portalEnabled && organization.portalSlug && (
            <Link
              href={`/p/${organization.portalSlug}`}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonStyles({ variant: "secondary", size: "sm" })}
            >
              View /p/{organization.portalSlug}
            </Link>
          )}
        </div>
      </div>

      {errorMsg && (
        <AlertBanner variant="danger" onDismiss={() => setErrorMsg(null)}>
          {errorMsg}
        </AlertBanner>
      )}
      {noticeMsg && (
        <AlertBanner variant="success" onDismiss={() => setNoticeMsg(null)}>
          {noticeMsg}
        </AlertBanner>
      )}

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4 rounded-md border border-border bg-canvas p-4"
      >
        <Checkbox
          label="Enable public Firm Portal (/p/[slug] and verified custom domain root)"
          checked={enabled}
          disabled={!canEdit || isSaving}
          onChange={(e) => setEnabled(e.target.checked)}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            id={`portal-slug-${organization.id}`}
            label="Portal URL Slug (/p/<slug>)"
            value={slug}
            disabled={!canEdit || isSaving}
            maxLength={48}
            monospace
            placeholder="pineforge-legal"
            onChange={(e) => setSlug(e.target.value)}
          />

          <Input
            id={`portal-headline-${organization.id}`}
            label="Portal Headline (Optional)"
            value={headline}
            disabled={!canEdit || isSaving}
            maxLength={MAX_PORTAL_HEADLINE_CHARS}
            placeholder="Client Tax & Diligence Exchange"
            onChange={(e) => setHeadline(e.target.value)}
          />
        </div>

        <Textarea
          id={`portal-description-${organization.id}`}
          label="Welcome Message (Optional)"
          rows={3}
          value={description}
          disabled={!canEdit || isSaving}
          maxLength={MAX_PORTAL_DESCRIPTION_CHARS}
          placeholder="Instructions for submitting confidential PDFs or opening an invited exchange link..."
          onChange={(e) => setDescription(e.target.value)}
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted">
            Only org File Requests explicitly marked &ldquo;List on Firm Portal&rdquo;
            are shown publicly.
          </span>
          {canEdit && (
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={isSaving}
            >
              Save Firm Portal
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
