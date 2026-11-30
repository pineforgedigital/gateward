export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { runProductionBootEnvCheck } = await import(
      "@/lib/config/boot-check"
    );
    runProductionBootEnvCheck();
  }
}
