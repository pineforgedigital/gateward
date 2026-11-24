import Link from "next/link";

export function PublicFooter() {
  return (
    <footer className="mx-auto flex w-full max-w-5xl flex-col gap-3 border-t border-border pt-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
      <p>Gateward — A Pineforge Digital product</p>
      <nav
        aria-label="Legal and security links"
        className="flex flex-wrap items-center gap-5"
      >
        <Link href="/solutions" className="transition-colors hover:text-zinc-200">
          Solutions
        </Link>
        <Link href="/verify" className="transition-colors hover:text-zinc-200">
          Verify Lab
        </Link>
        <Link href="/security" className="transition-colors hover:text-zinc-200">
          Security
        </Link>
        <Link href="/pricing" className="transition-colors hover:text-zinc-200">
          Pricing
        </Link>
        <Link
          href="/legal/terms"
          className="transition-colors hover:text-zinc-200"
        >
          Terms of Service
        </Link>
        <Link
          href="/legal/privacy"
          className="transition-colors hover:text-zinc-200"
        >
          Privacy Policy
        </Link>
      </nav>
    </footer>
  );
}
