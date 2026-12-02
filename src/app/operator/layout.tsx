import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { OperatorShell } from "@/components/operator/OperatorShell";
import { getCurrentSession } from "@/lib/auth/session";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";

export const dynamic = "force-dynamic";

export default async function OperatorLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }

  return (
    <OperatorShell userEmail={session.user.email}>{children}</OperatorShell>
  );
}
