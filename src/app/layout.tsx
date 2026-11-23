import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Gateward — Zero-Knowledge Encrypted Transfer",
  description:
    "Ephemeral, client-side encrypted file and secret transfers powered by Web Crypto AES-256-GCM.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Reading request headers opts dynamic rendering in so Next.js injects the per-request CSP nonce.
  await headers();

  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} dark`}
    >
      <body className="min-h-screen bg-canvas font-sans text-zinc-100 antialiased selection:bg-accent/20 selection:text-emerald-200">
        {children}
      </body>
    </html>
  );
}
