import Link from "next/link";
import { ShieldIcon } from "@/components/ui";

export function PublicFooter() {
  return (
    <footer className="border-t border-border bg-surface text-xs text-muted">
      <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-fg">Product</p>
            <ul className="space-y-2">
              <li>
                <Link href="/product/send" className="hover:text-fg">
                  Send files &amp; secrets
                </Link>
              </li>
              <li>
                <Link href="/product/dropboxes" className="hover:text-fg">
                  Client dropboxes
                </Link>
              </li>
              <li>
                <Link href="/product/rooms" className="hover:text-fg">
                  Exchange rooms
                </Link>
              </li>
              <li>
                <Link href="/product/matters" className="hover:text-fg">
                  Client matters
                </Link>
              </li>
              <li>
                <Link href="/pricing" className="hover:text-fg">
                  Pricing &amp; plans
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-fg">
              Solutions &amp; compare
            </p>
            <ul className="space-y-2">
              <li>
                <Link href="/solutions" className="hover:text-fg">
                  All industry solutions
                </Link>
              </li>
              <li>
                <Link href="/solutions/accounting" className="hover:text-fg">
                  Accounting &amp; CPA firms
                </Link>
              </li>
              <li>
                <Link href="/solutions/legal" className="hover:text-fg">
                  Law firms &amp; legal ops
                </Link>
              </li>
              <li>
                <Link href="/solutions/agencies" className="hover:text-fg">
                  Agencies &amp; MSPs
                </Link>
              </li>
              <li>
                <Link href="/solutions/it-security" className="hover:text-fg">
                  IT &amp; security teams
                </Link>
              </li>
              <li>
                <Link href="/compare/email" className="hover:text-fg">
                  Gateward vs. Email
                </Link>
              </li>
              <li>
                <Link href="/compare/cloud-drives" className="hover:text-fg">
                  Gateward vs. Cloud Drives
                </Link>
              </li>
              <li>
                <Link href="/compare/client-portals" className="hover:text-fg">
                  Gateward vs. Client Portals
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-fg">
              Resources &amp; trust
            </p>
            <ul className="space-y-2">
              <li>
                <Link href="/how-it-works" className="hover:text-fg">
                  How it works
                </Link>
              </li>
              <li>
                <Link href="/help" className="hover:text-fg">
                  Help center
                </Link>
              </li>
              <li>
                <Link href="/docs" className="hover:text-fg">
                  Developer docs
                </Link>
              </li>
              <li>
                <Link href="/security" className="hover:text-fg">
                  Security architecture
                </Link>
              </li>
              <li>
                <Link href="/verify" className="hover:text-fg">
                  Live Verify Lab
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-fg">Company &amp; legal</p>
            <ul className="space-y-2">
              <li>
                <Link href="/about" className="hover:text-fg">
                  About Gateward
                </Link>
              </li>
              <li>
                <Link href="/changelog" className="hover:text-fg">
                  Changelog
                </Link>
              </li>
              <li>
                <Link href="/signup" className="hover:text-fg">
                  Get started free
                </Link>
              </li>
              <li>
                <Link href="/login" className="hover:text-fg">
                  Sign in
                </Link>
              </li>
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
              <li>
                <a href="mailto:support@gateward.dev" className="hover:text-fg">
                  support@gateward.dev
                </a>
              </li>
              <li>
                <a href="mailto:security@gateward.dev" className="hover:text-fg">
                  security@gateward.dev
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-accent text-accent-fg shadow-2xs">
              <ShieldIcon className="h-3 w-3" />
            </span>
            <p>Gateward — A Pineforge Digital LLC product</p>
          </div>
          <p className="inline-flex items-center gap-1.5 text-xs text-fg-secondary">
            <ShieldIcon className="h-3.5 w-3.5 text-accent" />
            <span>
              Encrypted in your browser · Automatically deletes on schedule
            </span>
          </p>
        </div>
      </div>
    </footer>
  );
}
