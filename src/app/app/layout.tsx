import Link from "next/link";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/app/SignOutButton";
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
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-8">
      <header className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
            />
            <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 uppercase">
              Gateward
            </span>
          </Link>

          <nav aria-label="App navigation" className="flex items-center gap-4">
            <Link
              href="/app"
              className="text-xs font-medium text-zinc-300 transition-colors hover:text-accent"
            >
              Dashboard
            </Link>
            <Link
              href="/app/send"
              className="text-xs font-medium text-zinc-300 transition-colors hover:text-accent"
            >
              Send
            </Link>
            <Link
              href="/app/dropboxes"
              className="text-xs font-medium text-zinc-300 transition-colors hover:text-accent"
            >
              Dropboxes
            </Link>
            <Link
              href="/app/contacts"
              className="text-xs font-medium text-zinc-300 transition-colors hover:text-accent"
            >
              Contacts
            </Link>
            <Link
              href="/app/audit"
              className="text-xs font-medium text-zinc-300 transition-colors hover:text-accent"
            >
              Audit Log
            </Link>
            <Link
              href="/app/settings"
              className="text-xs font-medium text-zinc-300 transition-colors hover:text-accent"
            >
              Settings
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden font-mono text-xs text-muted sm:inline">
            {session.user.email}
          </span>
          <SignOutButton />
        </div>
      </header>

      <main className="mx-auto my-10 w-full max-w-4xl">{children}</main>

      <footer className="mx-auto w-full max-w-4xl border-t border-border pt-6 text-xs text-muted">
        Gateward — A Pineforge Digital product
      </footer>
    </div>
  );
}
