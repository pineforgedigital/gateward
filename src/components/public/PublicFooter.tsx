import Link from "next/link";
import { GatewardLogo, ShieldIcon } from "@/components/ui";
import { CHROME_WEB_STORE_EXTENSION_URL } from "@/lib/config/links";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_DOCUMENTS,
} from "@/lib/legal/config";

export function PublicFooter() {
  return (
    <footer className="border-t border-border bg-surface text-xs text-muted">
      <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
        <div className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-5">
          <div className="space-y-2">
            <p className="text-xs font-semibold text-fg">Product</p>
            <ul className="space-y-0.5">
              <li>
                <Link href="/product/send" className="inline-block py-1 leading-5 hover:text-fg">
                  Send files &amp; secrets
                </Link>
              </li>
              <li>
                <Link href="/product/dropboxes" className="inline-block py-1 leading-5 hover:text-fg">
                  File Requests
                </Link>
              </li>
              <li>
                <Link href="/product/rooms" className="inline-block py-1 leading-5 hover:text-fg">
                  Client Rooms
                </Link>
              </li>
              <li>
                <Link href="/product/matters" className="inline-block py-1 leading-5 hover:text-fg">
                  Client Folders
                </Link>
              </li>
              <li>
                <a
                  href={CHROME_WEB_STORE_EXTENSION_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block py-1 leading-5 hover:text-fg"
                >
                  Chrome extension
                </a>
              </li>
              <li>
                <Link href="/pricing" className="inline-block py-1 leading-5 hover:text-fg">
                  Pricing &amp; plans
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-fg">
              Solutions &amp; compare
            </p>
            <ul className="space-y-0.5">
              <li>
                <Link href="/solutions" className="inline-block py-1 leading-5 hover:text-fg">
                  All industry solutions
                </Link>
              </li>
              <li>
                <Link href="/compare" className="inline-block py-1 leading-5 hover:text-fg">
                  Compare Gateward
                </Link>
              </li>
              <li>
                <Link href="/solutions/accounting" className="inline-block py-1 leading-5 hover:text-fg">
                  Accounting &amp; CPA firms
                </Link>
              </li>
              <li>
                <Link href="/solutions/legal" className="inline-block py-1 leading-5 hover:text-fg">
                  Law firms &amp; legal ops
                </Link>
              </li>
              <li>
                <Link href="/solutions/agencies" className="inline-block py-1 leading-5 hover:text-fg">
                  Agencies &amp; MSPs
                </Link>
              </li>
              <li>
                <Link href="/solutions/it-security" className="inline-block py-1 leading-5 hover:text-fg">
                  IT &amp; security teams
                </Link>
              </li>
              <li>
                <Link href="/compare/email" className="inline-block py-1 leading-5 hover:text-fg">
                  Gateward vs. Email
                </Link>
              </li>
              <li>
                <Link href="/compare/cloud-drives" className="inline-block py-1 leading-5 hover:text-fg">
                  Gateward vs. Cloud Drives
                </Link>
              </li>
              <li>
                <Link href="/compare/client-portals" className="inline-block py-1 leading-5 hover:text-fg">
                  Gateward vs. Client Portals
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-fg">
              Resources &amp; trust
            </p>
            <ul className="space-y-0.5">
              <li>
                <Link href="/how-it-works" className="inline-block py-1 leading-5 hover:text-fg">
                  How it works
                </Link>
              </li>
              <li>
                <Link href="/help" className="inline-block py-1 leading-5 hover:text-fg">
                  Help center
                </Link>
              </li>
              <li>
                <Link href="/docs" className="inline-block py-1 leading-5 hover:text-fg">
                  Developer docs
                </Link>
              </li>
              <li>
                <Link href="/security" className="inline-block py-1 leading-5 hover:text-fg">
                  Security architecture
                </Link>
              </li>
              <li>
                <Link href="/verify" className="inline-block py-1 leading-5 hover:text-fg">
                  Verification tools
                </Link>
              </li>
              <li>
                <Link href="/status" className="inline-block py-1 leading-5 hover:text-fg">
                  System status
                </Link>
              </li>
              <li>
                <Link href="/report" className="inline-block py-1 leading-5 hover:text-fg">
                  Report abuse
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-fg">Company</p>
            <ul className="space-y-0.5">
              <li>
                <Link href="/about" className="inline-block py-1 leading-5 hover:text-fg">
                  About Gateward
                </Link>
              </li>
              <li>
                <Link href="/changelog" className="inline-block py-1 leading-5 hover:text-fg">
                  Changelog
                </Link>
              </li>
              <li>
                <Link href="/contact" className="inline-block py-1 leading-5 hover:text-fg">
                  Contact us
                </Link>
              </li>
              <li>
                <Link href="/feedback" className="inline-block py-1 leading-5 hover:text-fg">
                  Beta feedback
                </Link>
              </li>
              <li>
                <Link href="/signup" className="inline-block py-1 leading-5 hover:text-fg">
                  Get started free
                </Link>
              </li>
              <li>
                <Link href="/login" className="inline-block py-1 leading-5 hover:text-fg">
                  Log in
                </Link>
              </li>
              <li>
                <a
                  href={`mailto:${LEGAL_CONTACT_EMAIL}`}
                  className="inline-block break-all py-1 leading-5 hover:text-fg"
                >
                  {LEGAL_CONTACT_EMAIL}
                </a>
              </li>
            </ul>
          </div>

          <div className="col-span-2 space-y-2 lg:col-span-1">
            <p className="text-xs font-semibold text-fg">
              Legal &amp; compliance
            </p>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-0.5 lg:block lg:space-y-0.5">
              {LEGAL_DOCUMENTS.map((doc) => (
                <li key={doc.slug}>
                  <Link href={doc.href} className="inline-block py-1 leading-5 hover:text-fg">
                    {doc.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-3 border-t border-border pt-6 sm:mt-10 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2.5">
              <GatewardLogo className="h-5 w-5 shrink-0" />
              <p className="text-fg-secondary">Gateward by Pineforge Digital LLC</p>
            </div>
            <Link
              href="/status"
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-success"
              />
              <span>System status</span>
            </Link>
          </div>
          <p className="inline-flex items-center gap-1.5 text-xs text-muted">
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
