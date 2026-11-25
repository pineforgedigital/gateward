import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { cookies, headers } from "next/headers";
import { ThemeProvider, ToastProvider } from "@/components/ui";
import { parseThemePreference, THEME_COOKIE_NAME } from "@/lib/ui/theme";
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
  const cookieStore = await cookies();
  const initialTheme = parseThemePreference(
    cookieStore.get(THEME_COOKIE_NAME)?.value,
  );

  return (
    <html
      lang="en"
      data-theme={initialTheme}
      className={`${inter.variable} ${jetbrainsMono.variable}${
        initialTheme === "dark" ? " dark" : ""
      }`}
    >
      <body className="min-h-screen bg-canvas font-sans text-fg antialiased selection:bg-accent/20 selection:text-fg">
        <ThemeProvider initialTheme={initialTheme}>
          <ToastProvider>{children}</ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
