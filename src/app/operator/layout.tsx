import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { getCurrentSession } from "@/lib/auth/session";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    default: "Gateward Sentinel",
    template: "%s | Gateward Sentinel",
  },
  description: "Metadata-only platform security, health, and site controls.",
  robots: { index: false, follow: false },
};

export default async function OperatorRootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }

  return <>{children}</>;
}
