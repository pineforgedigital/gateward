import Link from "next/link";
import { RecoveryForm } from "@/components/auth/RecoveryForm";

export default function RecoveryPage() {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-10">
      <header className="mx-auto flex w-full max-w-lg items-center justify-between border-b border-border pb-6">
        <Link href="/" className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
          />
          <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 uppercase">
            Gateward
          </span>
        </Link>
        <Link
          href="/login"
          className="font-mono text-xs text-muted hover:text-zinc-200"
        >
          SIGN IN
        </Link>
      </header>

      <main className="mx-auto my-12 w-full max-w-lg">
        <RecoveryForm />
      </main>

      <footer className="mx-auto w-full max-w-lg border-t border-border pt-6 text-xs text-muted">
        Gateward — A Pineforge Digital product
      </footer>
    </div>
  );
}
