import Link from "next/link";
import { redirect } from "next/navigation";
import { AppNav } from "@/components/app/AppNav";
import { SignOutButton } from "@/components/app/SignOutButton";
import { VaultKeyProvider } from "@/components/app/VaultKeyProvider";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function AuthenticatedAppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/login");
  }

  return (
    <VaultKeyProvider>
      <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-8">
        <header className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
          <div className="flex items-center gap-5">
            <Link href="/" className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
              />
              <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 uppercase">
                Gateward
              </span>
            </Link>

            <AppNav />
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden font-mono text-xs text-muted lg:inline">
              {session.user.email}
            </span>
            <SignOutButton />
          </div>
        </header>

        <main className="mx-auto my-10 w-full max-w-5xl">{children}</main>

        <footer className="mx-auto w-full max-w-5xl border-t border-border pt-6 text-xs text-muted">
          Gateward — A Pineforge Digital product
        </footer>
      </div>
    </VaultKeyProvider>
  );
}
