import { headers } from "next/headers";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicHeader } from "@/components/public/PublicHeader";
import { getCurrentSession } from "@/lib/auth/session";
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

  const session = await getCurrentSession();

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-fg">
      <PublicHeader isAuthenticated={Boolean(session)} />
      <main className="w-full flex-1">{children}</main>
      <PublicFooter />
    </div>
  );
}
