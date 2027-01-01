import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PortalShell } from "@/components/branding/PortalShell";
import { FirmPortalHome } from "@/components/portal/FirmPortalHome";
import {
  CUSTOM_HOSTNAME_HEADER,
  CUSTOM_ORG_ID_HEADER,
} from "@/lib/orgs/domains";
import { loadPublicFirmPortalBySlug } from "@/lib/orgs/portal";
import { buildBrandAccentCss } from "@/lib/settings/branding";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const hdrs = await headers();
  const customOrgId = hdrs.get(CUSTOM_ORG_ID_HEADER);
  const portal = await loadPublicFirmPortalBySlug(slug, customOrgId);
  return {
    title: portal
      ? `${portal.branding.orgName ?? portal.orgName} | Private File Portal`
      : "Private File Portal",
    description: "Encrypted client file upload portal.",
    robots: { index: false, follow: false },
  };
}

export default async function FirmPortalSlugPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const hdrs = await headers();
  const nonce = hdrs.get("x-nonce") ?? undefined;
  const customOrgId = hdrs.get(CUSTOM_ORG_ID_HEADER);
  const customHostname = hdrs.get(CUSTOM_HOSTNAME_HEADER);

  const portal = await loadPublicFirmPortalBySlug(slug, customOrgId);
  if (!portal) {
    notFound();
  }

  const accentCss = buildBrandAccentCss(portal.branding.brandAccentHex);

  return (
    <PortalShell
      branding={portal.branding}
      brandAccentCss={accentCss}
      nonce={nonce}
      badgeLabel="Firm Portal"
      badgeKey="portal"
      customHostname={customHostname ?? portal.verifiedHostname}
    >
      <FirmPortalHome portal={portal} />
    </PortalShell>
  );
}
