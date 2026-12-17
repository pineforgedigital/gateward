import type { Metadata } from "next";
import { headers } from "next/headers";
import { OperatorSandboxBar } from "@/components/operator/OperatorSandboxBar";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicHeader } from "@/components/public/PublicHeader";
import { AnnouncementBanner } from "@/components/shared/AnnouncementBanner";
import { MaintenanceWatcher } from "@/components/shared/MaintenanceWatcher";
import { getCurrentSession } from "@/lib/auth/session";
import { getEffectiveSystemSettingsForSession } from "@/lib/operator/sandbox";
import { isAnnouncementActive } from "@/lib/operator/settings";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { resolveCanonicalUrl } from "@/lib/seo/origin";
import { GATEWARD_PATHNAME_HEADER } from "@/proxy";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const hdrs = await headers();
  if (hdrs.get(CUSTOM_ORG_ID_HEADER)) {
    return {};
  }
  const pathname = hdrs.get(GATEWARD_PATHNAME_HEADER);
  return {
    alternates: {
      canonical: resolveCanonicalUrl(pathname),
    },
  };
}

export default async function PublicLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const hdrs = await headers();
  if (hdrs.get(CUSTOM_ORG_ID_HEADER)) {
    return <>{children}</>;
  }

  const session = await getCurrentSession();
  const { settings: systemSettings, sandbox } =
    await getEffectiveSystemSettingsForSession(session);
  const serverTime = new Date().toISOString();
  const showAnnouncement = isAnnouncementActive(systemSettings, "public");

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-canvas text-fg">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-accent-fg focus:shadow-lg"
      >
        Skip to main content
      </a>
      {sandbox && (
        <OperatorSandboxBar
          draftSettings={sandbox.draft_settings}
          previewPlanTier={sandbox.preview_plan_tier}
          expiresAt={sandbox.expires_at}
          serverTime={serverTime}
        />
      )}
      <MaintenanceWatcher />
      <AnnouncementBanner
        message={showAnnouncement ? systemSettings.announcementBanner : null}
        level={systemSettings.announcementLevel}
        ctaLabel={systemSettings.announcementCtaLabel}
        ctaHref={systemSettings.announcementCtaHref}
      />
      <PublicHeader isAuthenticated={Boolean(session)} />
      <main id="main-content" tabIndex={-1} className="w-full flex-1 focus:outline-none">
        {children}
      </main>
      <PublicFooter />
    </div>
  );
}
