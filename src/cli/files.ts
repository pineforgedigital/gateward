import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import {
  MAX_BUNDLE_FILES,
  MAX_BUNDLE_FILENAME_CHARS,
  sanitizeBundleFilename,
} from "@/lib/crypto";
import { MAX_TOTAL_SIZE_BYTES } from "@/lib/transfers/validation";

export interface ResolvedSendFile {
  absolutePath: string;
  bundleName: string;
  size: number;
}

export interface ResolveSendInputOptions {
  maxFiles?: number;
  maxTotalBytes?: number;
}

export interface ResolveSendInputResult {
  files: ResolvedSendFile[];
  totalBytes: number;
  fromDirectory: boolean;
}

function makeUniqueBundleName(
  candidate: string,
  usedNames: Set<string>,
): string {
  const sanitized = sanitizeBundleFilename(candidate);
  if (!usedNames.has(sanitized)) {
    usedNames.add(sanitized);
    return sanitized;
  }

  const ext = path.extname(sanitized);
  const stem = ext ? sanitized.slice(0, -ext.length) : sanitized;
  let counter = 2;
  while (true) {
    const suffix = `-${counter}${ext}`;
    const trimmedStem = stem.slice(
      0,
      Math.max(1, MAX_BUNDLE_FILENAME_CHARS - suffix.length),
    );
    const next = `${trimmedStem}${suffix}`;
    if (!usedNames.has(next)) {
      usedNames.add(next);
      return next;
    }
    counter += 1;
  }
}

function flattenRelativePathToFilename(relPosixPath: string): string {
  const parts = relPosixPath
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..");
  if (parts.length <= 1) {
    return sanitizeBundleFilename(parts[0] ?? "unnamed-file");
  }
  return sanitizeBundleFilename(parts.join("__"));
}

async function walkDirectory(
  rootDir: string,
  currentDir: string,
  collected: Array<{ absolutePath: string; relPosixPath: string; size: number }>,
  maxFiles: number,
): Promise<void> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, "en"));

  for (const entry of entries) {
    const entryPath = path.join(currentDir, entry.name);
    const entryStats = await lstat(entryPath);

    if (entry.isSymbolicLink() || entryStats.isSymbolicLink()) {
      throw new Error(
        `Refusing symbolic link in directory bundle: ${entryPath}`,
      );
    }

    if (entryStats.isDirectory()) {
      await walkDirectory(rootDir, entryPath, collected, maxFiles);
      continue;
    }

    if (!entryStats.isFile()) {
      throw new Error(`Unsupported file system entry in directory: ${entryPath}`);
    }

    if (collected.length >= maxFiles) {
      throw new Error(
        `Directory bundle exceeds the maximum of ${maxFiles} files.`,
      );
    }

    const relPosixPath = path
      .relative(rootDir, entryPath)
      .split(path.sep)
      .join("/");

    collected.push({
      absolutePath: entryPath,
      relPosixPath,
      size: entryStats.size,
    });
  }
}

/**
 * Resolves explicit file paths and directory paths into a deterministic, symlink-free
 * bundle manifest candidate list. Performs a pre-read lstat size sum check before
 * callers read any file bytes into memory.
 */
export async function resolveSendInputFiles(
  inputPaths: readonly string[],
  options: ResolveSendInputOptions = {},
): Promise<ResolveSendInputResult> {
  if (inputPaths.length === 0) {
    throw new Error("Specify at least one file or directory path to send.");
  }

  const maxFiles = options.maxFiles ?? MAX_BUNDLE_FILES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_TOTAL_SIZE_BYTES;

  const discovered: Array<{
    absolutePath: string;
    candidateName: string;
    size: number;
  }> = [];
  let fromDirectory = false;

  for (const rawInput of inputPaths) {
    const absolutePath = path.resolve(rawInput);
    const stats = await lstat(absolutePath);

    if (stats.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link input: ${rawInput}`);
    }

    if (stats.isDirectory()) {
      fromDirectory = true;
      const dirFiles: Array<{
        absolutePath: string;
        relPosixPath: string;
        size: number;
      }> = [];
      await walkDirectory(absolutePath, absolutePath, dirFiles, maxFiles);
      if (dirFiles.length === 0) {
        throw new Error(`Directory contains no regular files: ${rawInput}`);
      }
      dirFiles.sort((a, b) => a.relPosixPath.localeCompare(b.relPosixPath, "en"));

      for (const file of dirFiles) {
        if (discovered.length >= maxFiles) {
          throw new Error(
            `Transfer exceeds the maximum of ${maxFiles} files per bundle.`,
          );
        }
        discovered.push({
          absolutePath: file.absolutePath,
          candidateName: flattenRelativePathToFilename(file.relPosixPath),
          size: file.size,
        });
      }
      continue;
    }

    if (!stats.isFile()) {
      throw new Error(`Input path is not a regular file or directory: ${rawInput}`);
    }

    if (discovered.length >= maxFiles) {
      throw new Error(
        `Transfer exceeds the maximum of ${maxFiles} files per bundle.`,
      );
    }

    discovered.push({
      absolutePath,
      candidateName: sanitizeBundleFilename(path.basename(absolutePath)),
      size: stats.size,
    });
  }

  let totalBytes = 0;
  for (const item of discovered) {
    totalBytes += item.size;
  }

  if (totalBytes > maxTotalBytes) {
    throw new Error(
      `Total input size (${totalBytes} bytes) exceeds maximum allowed (${maxTotalBytes} bytes).`,
    );
  }

  const usedNames = new Set<string>();
  const files: ResolvedSendFile[] = discovered.map((item) => ({
    absolutePath: item.absolutePath,
    bundleName: makeUniqueBundleName(item.candidateName, usedNames),
    size: item.size,
  }));

  return {
    files,
    totalBytes,
    fromDirectory,
  };
}
