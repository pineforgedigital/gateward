"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BrandedPortalHeader } from "@/components/branding/BrandedPortalHeader";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from "@/components/ui";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import {
  type BrandingConfig,
  DEFAULT_BRAND_ACCENT_HEX,
  MAX_BRAND_LOGO_BYTES,
  MAX_ORG_NAME_LENGTH,
  sanitizeBrandAccentHex,
  validateBrandLogoDataUri,
} from "@/lib/settings/branding";

interface BrandingEditorProps {
  initialBranding: BrandingConfig;
  planTier: PlanTier;
}

export function BrandingEditor({
  initialBranding,
  planTier,
}: BrandingEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewScopeRef = useRef<HTMLDivElement | null>(null);

  const [orgName, setOrgName] = useState(initialBranding.orgName ?? "");
  const [brandLogoUrl, setBrandLogoUrl] = useState<string | null>(
    initialBranding.brandLogoUrl,
  );
  const [accentHexInput, setAccentHexInput] = useState(
    initialBranding.brandAccentHex ?? "",
  );

  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const validatedAccent = sanitizeBrandAccentHex(accentHexInput);
  const canCustomizeBranding = getPlanLimits(planTier).customBranding;

  useEffect(() => {
    const scopeEl = previewScopeRef.current;
    if (!scopeEl) return;

    if (validatedAccent) {
      scopeEl.style.setProperty("--color-accent", validatedAccent);
      scopeEl.style.setProperty("--brand-accent", validatedAccent);
    } else {
      scopeEl.style.removeProperty("--color-accent");
      scopeEl.style.removeProperty("--brand-accent");
    }
  }, [validatedAccent]);

  const previewBranding: BrandingConfig = {
    orgName: orgName.trim() || null,
    brandLogoUrl,
    brandAccentHex: validatedAccent,
  };

  async function handleLogoSelect(e: React.ChangeEvent<HTMLInputElement>) {
    setErrorMessage(null);
    setStatusMessage(null);

    const file = e.target.files?.[0];
    if (!file) return;

    if (
      file.type !== "image/png" &&
      file.type !== "image/jpeg" &&
      file.type !== "image/webp"
    ) {
      setErrorMessage("Logo must be a PNG, JPEG, or WebP raster image.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    if (file.size > MAX_BRAND_LOGO_BYTES) {
      setErrorMessage(
        `Logo exceeds the ${MAX_BRAND_LOGO_BYTES / 1024} KiB limit.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const dataUri = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          resolve(reader.result);
        } else {
          reject(new Error("Could not read logo file."));
        }
      };
      reader.onerror = () => reject(new Error("Could not read logo file."));
      reader.readAsDataURL(file);
    }).catch(() => null);

    if (!dataUri) {
      setErrorMessage("Could not read selected logo image.");
      return;
    }

    const check = validateBrandLogoDataUri(dataUri);
    if (!check.ok) {
      setErrorMessage(check.error);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setBrandLogoUrl(dataUri);
  }

  async function persistBranding(payload: {
    org_name: string | null;
    brand_logo_url: string | null;
    brand_accent_hex: string | null;
  }) {
    setIsSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch("/api/settings/branding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        org_name?: string | null;
        brand_logo_url?: string | null;
        brand_accent_hex?: string | null;
      } | null;

      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to update branding settings.");
      }

      setOrgName(data?.org_name ?? "");
      setBrandLogoUrl(data?.brand_logo_url ?? null);
      setAccentHexInput(data?.brand_accent_hex ?? "");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setStatusMessage(
        "Branding saved. Active client /d/[id] and /u/[id] portals reflect this theme.",
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to save branding settings.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (accentHexInput.trim().length > 0 && !validatedAccent) {
      setErrorMessage("Accent color must use strict #RRGGBB hex format.");
      return;
    }

    await persistBranding({
      org_name: orgName.trim() || null,
      brand_logo_url: brandLogoUrl,
      brand_accent_hex: validatedAccent,
    });
  }

  async function handleResetDefault() {
    await persistBranding({
      org_name: null,
      brand_logo_url: null,
      brand_accent_hex: null,
    });
  }

  return (
    <Card>
      <CardHeader>
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          B2B Client Portals
        </p>
        <CardTitle>Organization Branding</CardTitle>
        <CardDescription>
          Customize the header and accent color shown on your active outbound
          reveal (<span className="font-mono">/d/[id]</span>) and inbound
          dropbox (<span className="font-mono">/u/[id]</span>) pages.
          Unavailable or burned links remain neutral.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form
          onSubmit={(e) => void handleSave(e)}
          className="space-y-5 border-t border-border pt-5"
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Input
              id="brand-org-name"
              label="Organization Name"
              type="text"
              maxLength={MAX_ORG_NAME_LENGTH}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="e.g., Acme Security Advisory"
            />

            <div className="space-y-1.5">
              <label
                htmlFor="brand-accent-hex"
                className="block font-mono text-[11px] font-medium tracking-wider text-muted uppercase"
              >
                Accent Color (#RRGGBB)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Pick brand accent color"
                  value={validatedAccent ?? DEFAULT_BRAND_ACCENT_HEX}
                  onChange={(e) =>
                    setAccentHexInput(e.target.value.toUpperCase())
                  }
                  className="h-10 w-11 cursor-pointer rounded-md border border-border bg-canvas p-0.5"
                />
                <Input
                  id="brand-accent-hex"
                  type="text"
                  maxLength={7}
                  monospace
                  value={accentHexInput}
                  onChange={(e) => setAccentHexInput(e.target.value)}
                  placeholder={`${DEFAULT_BRAND_ACCENT_HEX} (Default)`}
                  wrapperClassName="flex-1"
                />
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="brand-logo-file"
              className="block font-mono text-[11px] font-medium tracking-wider text-muted uppercase"
            >
              Organization Logo (PNG, JPEG, or WebP · Max 128 KiB)
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                id="brand-logo-file"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handleLogoSelect(e)}
                className="text-xs text-fg-secondary file:mr-3 file:rounded-md file:border file:border-border file:bg-elevated file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-fg hover:file:border-accent/60"
              />
              {brandLogoUrl && (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    setBrandLogoUrl(null);
                    if (fileInputRef.current) fileInputRef.current.value = "";
                  }}
                >
                  Remove Logo
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <p className="font-mono text-xs text-muted uppercase">
              Live Branded Header Preview
            </p>
            <div
              ref={previewScopeRef}
              className="brand-preview-scope rounded-md border border-border bg-canvas p-5"
            >
              <BrandedPortalHeader
                branding={previewBranding}
                badgeLabel="ACCOUNTLESS REVEAL"
              />
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono text-xs text-accent">
                  Zero-knowledge AES-256-GCM active
                </span>
                <span className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-accent-fg">
                  Sample Branded Action
                </span>
              </div>
            </div>
          </div>

          {errorMessage && (
            <AlertBanner
              variant="danger"
              onDismiss={() => setErrorMessage(null)}
            >
              {errorMessage}
            </AlertBanner>
          )}

          {statusMessage && (
            <AlertBanner
              variant="success"
              onDismiss={() => setStatusMessage(null)}
            >
              {statusMessage}
            </AlertBanner>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isSaving}
              onClick={() => void handleResetDefault()}
            >
              Reset to Gateward Default
            </Button>
            {canCustomizeBranding ? (
              <Button
                type="submit"
                variant="primary"
                loading={isSaving}
                disabled={isSaving}
              >
                {isSaving ? "Saving..." : "Save Branding"}
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant="warning">Pro Feature</Badge>
                <Link
                  href="/app/billing"
                  className={buttonStyles({ variant: "primary", size: "sm" })}
                >
                  Upgrade to Save Branding
                </Link>
              </div>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
