import { describe, expect, it } from "vitest";
import {
  formatRecipientMessage,
  RECIPIENT_LOCALES,
  RECIPIENT_MESSAGES,
  resolveInitialRecipientLocale,
} from "@/lib/i18n/recipient";
import { buildRequestNewLinkMessage } from "@/lib/transfers/recovery-message";

function collectLeafEntries(
  obj: unknown,
  prefix = "",
): Array<{ path: string; value: string }> {
  if (typeof obj === "string") {
    return [{ path: prefix, value: obj }];
  }
  if (!obj || typeof obj !== "object") {
    throw new Error(`Unexpected non-object leaf at ${prefix}`);
  }
  const entries: Array<{ path: string; value: string }> = [];
  for (const key of Object.keys(obj as Record<string, unknown>).sort()) {
    const nextPath = prefix ? `${prefix}.${key}` : key;
    entries.push(
      ...collectLeafEntries((obj as Record<string, unknown>)[key], nextPath),
    );
  }
  return entries;
}

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{[a-zA-Z0-9_]+\}/g) ?? [];
  return [...new Set(matches)].sort();
}

describe("Zero-Dependency Recipient i18n Groundwork", () => {
  it("maintains 100% key and placeholder parity across en, es, and fr locales", () => {
    const enLeaves = collectLeafEntries(RECIPIENT_MESSAGES.en);
    const enKeys = enLeaves.map((e) => e.path);
    const enMap = new Map(enLeaves.map((e) => [e.path, e.value]));

    expect(enKeys.length).toBeGreaterThan(100);

    for (const locale of RECIPIENT_LOCALES) {
      const leaves = collectLeafEntries(RECIPIENT_MESSAGES[locale]);
      const keys = leaves.map((e) => e.path);
      expect(keys, `Key mismatch in locale "${locale}"`).toEqual(enKeys);

      for (const { path, value } of leaves) {
        expect(value.trim().length, `Empty string at ${locale}.${path}`).toBeGreaterThan(0);
        const expectedPlaceholders = extractPlaceholders(enMap.get(path)!);
        const actualPlaceholders = extractPlaceholders(value);
        expect(
          actualPlaceholders,
          `Placeholder mismatch at ${locale}.${path}`,
        ).toEqual(expectedPlaceholders);
      }
    }

    // Confirm starter locales actually translate key headings
    expect(RECIPIENT_MESSAGES.es.reveal.status.missingKeyHeading).not.toBe(
      RECIPIENT_MESSAGES.en.reveal.status.missingKeyHeading,
    );
    expect(RECIPIENT_MESSAGES.fr.reveal.status.missingKeyHeading).not.toBe(
      RECIPIENT_MESSAGES.en.reveal.status.missingKeyHeading,
    );
  });

  it("resolves initial locale safely from stored preference or navigator languages", () => {
    expect(resolveInitialRecipientLocale("es", ["en-US"])).toBe("es");
    expect(resolveInitialRecipientLocale("FR", ["en-US"])).toBe("fr");
    expect(resolveInitialRecipientLocale("de", ["es-MX", "en-US"])).toBe("es");
    expect(resolveInitialRecipientLocale(null, ["fr-CA", "en-US"])).toBe("fr");
    expect(resolveInitialRecipientLocale(null, ["ja-JP"])).toBe("en");
    expect(resolveInitialRecipientLocale(undefined, undefined)).toBe("en");
  });

  it("formats placeholders safely and localizes zero-knowledge recovery messages", () => {
    expect(
      formatRecipientMessage("Hello {name}, {count} files", {
        name: "Alice",
        count: 3,
      }),
    ).toBe("Hello Alice, 3 files");

    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    const esMsg = buildRequestNewLinkMessage({
      kind: "transfer",
      resourceId: uuid,
      reason: "missing_key",
      locale: "es",
    });
    expect(esMsg).toContain(uuid);
    expect(esMsg).toContain("Hola");

    const frMsg = buildRequestNewLinkMessage({
      kind: "dropbox",
      resourceId: "bad-id#secret",
      reason: "unavailable",
      locale: "fr",
    });
    expect(frMsg).toContain("Bonjour");
    expect(frMsg).not.toContain("secret");
  });
});
