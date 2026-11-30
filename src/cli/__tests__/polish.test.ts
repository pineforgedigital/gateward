import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveCliServerOrigin } from "@/cli/args";
import {
  COMPLETION_SHELLS,
  generateCompletionScript,
} from "@/cli/commands/completion";
import { CLI_VERSION, getCliVersionInfo } from "@/cli/commands/version";
import { resolveSendInputFiles } from "@/cli/files";
import {
  createCliProgressReporter,
  formatBytes,
  formatDurationSeconds,
  formatProgressLine,
} from "@/cli/progress";

describe("CLI polish: progress telemetry, directory bundling, completions, and version", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
    tempDirs.length = 0;
  });

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "gateward-cli-polish-"));
    tempDirs.push(dir);
    return dir;
  }

  it("formats chunked progress telemetry and suppresses output when disabled", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.5 KiB");
    expect(formatDurationSeconds(65)).toBe("1m 05s");

    const line = formatProgressLine({
      action: "Uploading",
      completedChunks: 1,
      totalChunks: 2,
      transferredBytes: 5 * 1024 * 1024,
      totalBytes: 10 * 1024 * 1024,
      elapsedMs: 1000,
    });
    expect(line).toContain("Uploading: 50%");
    expect(line).toContain("chunk 1/2");
    expect(line).toContain("5.00 MiB/s");
    expect(line).toContain("ETA 1s");

    const disabledChunks: string[] = [];
    const disabled = createCliProgressReporter({
      action: "Uploading",
      enabled: false,
      totalChunks: 2,
      totalBytes: 100,
      write: (s) => disabledChunks.push(s),
    });
    disabled.update(1, 50);
    disabled.finish("Uploaded");
    expect(disabledChunks).toEqual([]);

    const ttyChunks: string[] = [];
    let tick = 1000;
    const active = createCliProgressReporter({
      action: "Uploading",
      enabled: true,
      totalChunks: 2,
      totalBytes: 1024,
      write: (s) => ttyChunks.push(s),
      now: () => tick,
    });
    tick = 2000;
    active.update(1, 512);
    active.finish("Uploaded");
    expect(ttyChunks.length).toBe(2);
    expect(ttyChunks[0]).toContain("50%");
    expect(ttyChunks[1]).toContain("Uploaded: 100%");
    expect(ttyChunks[1]?.endsWith("\n")).toBe(true);
  });

  it("resolves directories deterministically, flattens paths safely, and resolves collisions", async () => {
    const root = await makeTempDir();
    const pkgDir = path.join(root, "client-pack");
    await mkdir(path.join(pkgDir, "nested"), { recursive: true });
    await writeFile(path.join(pkgDir, "b.txt"), "beta", "utf8");
    await writeFile(path.join(pkgDir, "nested", "a.txt"), "alpha", "utf8");
    await writeFile(path.join(pkgDir, "nested__a.txt"), "collision", "utf8");

    const resolved = await resolveSendInputFiles([pkgDir]);
    expect(resolved.fromDirectory).toBe(true);
    expect(resolved.files.map((f) => f.bundleName)).toEqual([
      "b.txt",
      "nested__a.txt",
      "nested__a-2.txt",
    ]);
    expect(resolved.totalBytes).toBe(18);
  });

  it("fails fast on oversized directories before opening files and enforces file limits", async () => {
    const root = await makeTempDir();
    const bigDir = path.join(root, "big");
    await mkdir(bigDir, { recursive: true });
    await writeFile(path.join(bigDir, "one.bin"), Buffer.alloc(60));
    await writeFile(path.join(bigDir, "two.bin"), Buffer.alloc(60));

    await expect(
      resolveSendInputFiles([bigDir], { maxTotalBytes: 100 }),
    ).rejects.toThrow(/exceeds maximum allowed/i);

    await expect(
      resolveSendInputFiles([bigDir], { maxFiles: 1 }),
    ).rejects.toThrow(/maximum of 1 files/i);
  });

  it("refuses symbolic links inside directories and direct arguments", async () => {
    const root = await makeTempDir();
    const dir = path.join(root, "links");
    await mkdir(dir, { recursive: true });
    const targetFile = path.join(root, "secret.txt");
    await writeFile(targetFile, "top-secret", "utf8");

    const linkPath = path.join(dir, "alias.txt");
    let createdSymlink = true;
    try {
      await symlink(targetFile, linkPath);
    } catch {
      createdSymlink = false;
    }

    if (createdSymlink) {
      await expect(resolveSendInputFiles([dir])).rejects.toThrow(/symbolic link/i);
      await expect(resolveSendInputFiles([linkPath])).rejects.toThrow(/symbolic link/i);
    }
  });

  it("generates shell completions and version compatibility output referencing PROTOCOL.md", () => {
    for (const shell of COMPLETION_SHELLS) {
      const script = generateCompletionScript(shell);
      expect(script.length).toBeGreaterThan(80);
      expect(script).toContain("gateward");
      expect(script).toContain("completion");
    }

    const versionInfo = getCliVersionInfo();
    expect(versionInfo.cli).toBe("gateward");
    expect(versionInfo.version).toBe(CLI_VERSION);
    expect(versionInfo.protocolSpec).toBe("docs/PROTOCOL.md");
    expect(versionInfo.supportedPayloadVersions).toEqual([1, 2]);
  });

  it("prefers CLI flag, then GATEWARD_URL, then GATEWARD_SERVER_URL", () => {
    const prevUrl = process.env.GATEWARD_URL;
    const prevServer = process.env.GATEWARD_SERVER_URL;
    try {
      process.env.GATEWARD_URL = "https://primary.example.com/";
      process.env.GATEWARD_SERVER_URL = "https://fallback.example.com/";
      expect(resolveCliServerOrigin(null)).toBe("https://primary.example.com");
      expect(resolveCliServerOrigin("https://flag.example.com/")).toBe(
        "https://flag.example.com",
      );
      delete process.env.GATEWARD_URL;
      expect(resolveCliServerOrigin(null)).toBe("https://fallback.example.com");
    } finally {
      if (prevUrl === undefined) delete process.env.GATEWARD_URL;
      else process.env.GATEWARD_URL = prevUrl;
      if (prevServer === undefined) delete process.env.GATEWARD_SERVER_URL;
      else process.env.GATEWARD_SERVER_URL = prevServer;
    }
  });
});
