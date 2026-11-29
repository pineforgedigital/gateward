import {
  test as base,
  expect,
  type BrowserContext,
  type Page,
} from "@playwright/test";

export interface GuardedContextResult {
  context: BrowserContext;
  page: Page;
}

interface StrictGuardFixtures {
  createGuardedContext: () => Promise<GuardedContextResult>;
}

function isCspOrConsoleError(type: string, text: string): boolean {
  if (type === "error") {
    return true;
  }
  const lower = text.toLowerCase();
  return (
    lower.includes("content security policy") ||
    lower.includes("refused to execute") ||
    lower.includes("refused to load") ||
    lower.includes("refused to connect") ||
    lower.includes("violates the following content security policy")
  );
}

function attachPageErrorListeners(
  page: Page,
  errors: string[],
  label: string,
): void {
  page.on("pageerror", (err) => {
    errors.push(`[${label} pageerror] ${err.name}: ${err.message}`);
  });

  page.on("console", (msg) => {
    const text = msg.text();
    if (isCspOrConsoleError(msg.type(), text)) {
      errors.push(`[${label} console.${msg.type()}] ${text}`);
    }
  });
}

export const test = base.extend<StrictGuardFixtures>({
  page: async ({ page }, use, testInfo) => {
    const errors: string[] = [];
    attachPageErrorListeners(page, errors, "primary");

    await use(page);

    if (errors.length > 0 && testInfo.status === "passed") {
      throw new Error(
        `Browser runtime/CSP errors detected during "${testInfo.title}":\n${errors.join("\n")}`,
      );
    }
    expect(
      errors,
      `Browser runtime/CSP errors detected during "${testInfo.title}":\n${errors.join("\n")}`,
    ).toEqual([]);
  },

  createGuardedContext: async ({ browser }, use, testInfo) => {
    const createdContexts: BrowserContext[] = [];
    const errors: string[] = [];

    await use(async () => {
      const context = await browser.newContext({
        baseURL: "http://localhost:3000",
        acceptDownloads: true,
      });
      createdContexts.push(context);
      const label = `guest-${createdContexts.length}`;
      context.on("page", (newPage) => {
        attachPageErrorListeners(newPage, errors, label);
      });
      const page = await context.newPage();
      return { context, page };
    });

    for (const ctx of createdContexts) {
      await ctx.close().catch(() => undefined);
    }

    expect(
      errors,
      `Guest context runtime/CSP errors detected during "${testInfo.title}":\n${errors.join("\n")}`,
    ).toEqual([]);
  },
});

export { expect };
