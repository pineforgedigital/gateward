"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BrandedPortalHeader } from "@/components/branding/BrandedPortalHeader";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import {
  type BrandingConfig,
  MAX_BRAND_LOGO_BYTES,
  MAX_ORG_NAME_LENGTH,
  sanitizeBrandAccentHex,
  validateBrandLogoDataUri,
} from "@/lib/settings/branding";

interface BrandingEditorProps {
  initialBranding: BrandingConfig;
  planTier: PlanTier;
}

const DEFAULT_GATEWARD_EMERALD = "#10B981";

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
    <section className="rounded-lg border border-border bg-surface p-6 sm:p-8">
      <p className="font-mono text-xs tracking-widest text-accent uppercase">
        B2B Client Portals
      </p>
      <h2 className="mt-1 text-lg font-semibold text-zinc-50 sm:text-xl">
        Organization Branding
      </h2>
      <p className="mt-1 text-xs text-zinc-400">
        Customize the header and accent color shown on your active outbound
        reveal (<span className="font-mono">/d/[id]</span>) and inbound dropbox (
        <span className="font-mono">/u/[id]</span>) pages. Unavailable or burned
        links remain neutral.
      </p>

      <form
        onSubmit={handleSave}
        className="mt-6 space-y-5 border-t border-border pt-5"
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label
              htmlFor="brand-org-name"
              className="block font-mono text-xs text-muted uppercase"
            >
              Organization Name
            </label>
            <input
              id="brand-org-name"
              type="text"
              maxLength={MAX_ORG_NAME_LENGTH}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="e.g., Acme Security Advisory"
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="brand-accent-hex"
              className="block font-mono text-xs text-muted uppercase"
            >
              Accent Color (#RRGGBB)
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                type="color"
                aria-label="Pick brand accent color"
                value={validatedAccent ?? DEFAULT_GATEWARD_EMERALD}
                onChange={(e) => setAccentHexInput(e.target.value.toUpperCase())}
                className="h-9 w-11 cursor-pointer rounded border border-border bg-canvas p-0.5"
              />
              <input
                id="brand-accent-hex"
                type="text"
                maxLength={7}
                value={accentHexInput}
                onChange={(e) => setAccentHexInput(e.target.value)}
                placeholder="#10B981 (Default)"
                className="flex-1 rounded-md border border-border bg-canvas px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div>
          <label
            htmlFor="brand-logo-file"
            className="block font-mono text-xs text-muted uppercase"
          >
            Organization Logo (PNG, JPEG, or WebP · Max 128 KiB)
          </label>
          <div className="mt-1.5 flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              id="brand-logo-file"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleLogoSelect}
              className="text-xs text-zinc-300 file:mr-3 file:rounded file:border file:border-border file:bg-elevated file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-zinc-200 hover:file:border-accent/60"
            />
            {brandLogoUrl && (
              <button
                type="button"
                onClick={() => {
                  setBrandLogoUrl(null);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }}
                className="rounded border border-danger/40 bg-danger/10 px-2.5 py-1 text-xs text-danger hover:bg-danger/20"
              >
                Remove Logo
              </button>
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
              <span className="rounded bg-accent px-3 py-1.5 text-xs font-semibold text-zinc-950">
                Sample Branded Action
              </span>
            </div>
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-danger/40 bg-danger/10 p-3 text-xs text-rose-200"
          >
            {errorMessage}
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            className="rounded-md border border-accent/40 bg-accent/10 p-3 text-xs text-emerald-200"
          >
            {statusMessage}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={isSaving}
            onClick={handleResetDefault}
            className="rounded border border-border bg-elevated px-4 py-2 text-xs font-medium text-zinc-300 hover:border-zinc-500 disabled:opacity-40"
          >
            Reset to Gateward Default
          </button>
          {canCustomizeBranding ? (
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-md bg-accent px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-40"
            >
              {isSaving ? "Saving..." : "Save Branding"}
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1 font-mono text-[11px] text-warning uppercase">
                Pro Feature
              </span>
              <Link
                href="/app/billing"
                className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
              >
                Upgrade to Save Branding
              </Link>
            </div>
          )}
        </div>
      </form>
    </section>
  );
}
