import { OperatorSandboxConsole } from "@/components/operator/OperatorSandboxConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { getActiveOperatorSandbox } from "@/lib/operator/sandbox";
import { getSystemSettings } from "@/lib/operator/settings";

export const dynamic = "force-dynamic";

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
