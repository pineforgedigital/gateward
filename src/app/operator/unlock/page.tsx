import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { OperatorUnlockForm } from "@/components/operator/OperatorUnlockForm";
import { getCurrentSession } from "@/lib/auth/session";
import {
  isOperatorConsoleUnlocked,
  isVerifiedOperatorSession,
  sanitizeOperatorNextPath,
} from "@/lib/operator/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Unlock",
};

export default async function OperatorUnlockPage(props: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }

  const sp = await props.searchParams;
  const rawNext = Array.isArray(sp.next) ? sp.next[0] : sp.next;
  const safeNext = sanitizeOperatorNextPath(rawNext);

  if (isOperatorConsoleUnlocked(session)) {
    redirect(safeNext);
  }

  return (
    <OperatorUnlockForm userEmail={session.user.email} nextPath={safeNext} />
  );
}
