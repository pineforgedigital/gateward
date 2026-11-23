import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicHeader } from "@/components/public/PublicHeader";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function PublicLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getCurrentSession();

  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-10">
      <PublicHeader isAuthenticated={Boolean(session)} />
      <main className="mx-auto my-12 w-full max-w-5xl">{children}</main>
      <PublicFooter />
    </div>
  );
}
