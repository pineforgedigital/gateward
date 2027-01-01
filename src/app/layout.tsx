import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { headers } from "next/headers";
import { ToastProvider } from "@/components/ui";
import {
  DEFAULT_OG_IMAGE_ALT,
  resolveDefaultOgImageUrl,
} from "@/lib/seo/metadata";
import { resolveCanonicalOrigin } from "@/lib/seo/origin";
import { GATEWARD_STRIPE_CSP_HEADER } from "@/proxy";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-plus-jakarta-sans",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
  preload: false,
});

const defaultOgImageUrl = resolveDefaultOgImageUrl();

export const metadata: Metadata = {
  metadataBase: new URL(resolveCanonicalOrigin()),
  applicationName: "Gateward",
  title: "Gateward | Zero-Knowledge Encrypted Transfer",
  description:
    "Self-destructing, browser-encrypted file transfers, client File Requests, and Client Rooms.",
  openGraph: {
    siteName: "Gateward",
    locale: "en_US",
    type: "website",
    images: [
      {
        url: defaultOgImageUrl,
        width: 1200,
        height: 630,
        alt: DEFAULT_OG_IMAGE_ALT,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    images: [defaultOgImageUrl],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Reading request headers opts dynamic rendering in so Next.js injects the per-request CSP nonce.
  const requestHeaders = await headers();
  const stripeCspEnabled = requestHeaders.get(GATEWARD_STRIPE_CSP_HEADER) === "1";

  return (
    <html
      lang="en"
      data-stripe-csp={stripeCspEnabled ? "1" : undefined}
      className={`${plusJakartaSans.variable} ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen bg-canvas font-sans text-fg antialiased selection:bg-accent/15 selection:text-fg">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
