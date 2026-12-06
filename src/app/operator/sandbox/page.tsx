import type { Metadata } from "next";
import { OperatorSandboxConsole } from "@/components/operator/OperatorSandboxConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { getActiveOperatorSandbox } from "@/lib/operator/sandbox";
import { getSystemSettings } from "@/lib/operator/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sandbox Preview",
};

export default async function OperatorSandboxPage() {
  const session = await requireUnlockedOperatorPage("/operator/sandbox");
  const [sandbox, liveSettings] = await Promise.all([
    getActiveOperatorSandbox(session),
    getSystemSettings(),
  ]);

  return (
    <OperatorSandboxConsole
      initialSandbox={sandbox}
      initialLiveSettings={liveSettings}
    />
  );
}
