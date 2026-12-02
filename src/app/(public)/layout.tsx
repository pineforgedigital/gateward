import { headers } from "next/headers";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicHeader } from "@/components/public/PublicHeader";
import { AnnouncementBanner } from "@/components/shared/AnnouncementBanner";
import { getCurrentSession } from "@/lib/auth/session";
import { getSystemSettings } from "@/lib/operator/settings";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";

export const dynamic = "force-dynamic";

export default async function PublicLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const hdrs = await headers();
  if (hdrs.get(CUSTOM_ORG_ID_HEADER)) {
    return <>{children}</>;
  }

  const [session, systemSettings] = await Promise.all([
    getCurrentSession(),
    getSystemSettings(),
  ]);

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-fg">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-accent-fg focus:shadow-lg"
      >
        Skip to main content
      </a>
      <AnnouncementBanner
        message={systemSettings.announcementBanner}
        level={systemSettings.announcementLevel}
      />
      <PublicHeader isAuthenticated={Boolean(session)} />
      <main id="main-content" tabIndex={-1} className="w-full flex-1 focus:outline-none">
        {children}
      </main>
      <PublicFooter />
    </div>
  );
}
