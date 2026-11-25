import Link from "next/link";
import { ShieldIcon } from "@/components/ui";

export function PublicFooter() {
  return (
    <footer className="border-t border-border bg-surface/50 text-xs text-muted">
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-2.5 sm:col-span-2 lg:col-span-1">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 rounded-full bg-accent"
              />
              <span className="font-mono text-xs font-semibold tracking-wider text-fg uppercase">
                Gateward
              </span>
            </div>
            <p className="leading-relaxed text-muted">
              Ephemeral zero-knowledge file, bundle &amp; secret transfers. Built
              as an armored truck — never a permanent vault or HIPAA store.
            </p>
          </div>

          <div className="space-y-2">
            <p className="font-mono text-[10px] font-semibold tracking-widest text-fg-secondary uppercase">
              Product
            </p>
            <ul className="space-y-1.5">
              <li>
                <Link href="/solutions" className="hover:text-fg">
                  B2B Solutions
                </Link>
              </li>
              <li>
                <Link href="/pricing" className="hover:text-fg">
                  Pricing &amp; Plans
                </Link>
              </li>
              <li>
                <Link href="/signup" className="hover:text-fg">
                  Create Account
                </Link>
              </li>
              <li>
                <Link href="/login" className="hover:text-fg">
                  Sign In
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <p className="font-mono text-[10px] font-semibold tracking-widest text-fg-secondary uppercase">
              Trust &amp; Verification
            </p>
            <ul className="space-y-1.5">
              <li>
                <Link href="/security" className="hover:text-fg">
                  Security &amp; Threat Model
                </Link>
              </li>
              <li>
                <Link href="/verify" className="hover:text-fg">
                  Cryptographic Inspector Lab
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <p className="font-mono text-[10px] font-semibold tracking-widest text-fg-secondary uppercase">
              Legal
            </p>
            <ul className="space-y-1.5">
              <li>
                <Link href="/legal/terms" className="hover:text-fg">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link href="/legal/privacy" className="hover:text-fg">
                  Privacy Policy
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p>Gateward — A Pineforge Digital LLC product</p>
          <p className="inline-flex items-center gap-1.5 font-mono text-[11px]">
            <ShieldIcon className="h-3.5 w-3.5 text-accent" />
            <span>Native Web Crypto · Zero Server Plaintext</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
