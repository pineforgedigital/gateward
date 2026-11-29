import fs from "node:fs/promises";
import { expect, type Page } from "@playwright/test";

export function uniqueEmail(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `e2e-pw-${prefix}-${Date.now()}-${rand}@gateward.dev`;
}

export interface SignedUpAccount {
  email: string;
  password: string;
  recoveryKey: string;
  downloadedKeyContents: string;
}

/**
 * Signs up a fresh Gateward account through the real browser UI (`/signup`),
 * exercising browser X25519 keygen, PBKDF2 split keys, Recovery Key download
 * confirmation, and off-main-thread Web Worker PoW.
 */
export async function signUpViaUi(
  page: Page,
  email: string,
  password: string,
): Promise<SignedUpAccount> {
  await page.goto("/signup");

  await page.locator("#signup-email").fill(email);
  await page.locator("#signup-password").fill(password);
  await page.locator("#signup-confirm").fill(password);
  await page.locator("#signup-tos").check();

  await page
    .getByRole("button", { name: /Generate Keys & Continue/i })
    .click();

  await expect(
    page.getByRole("heading", { name: /Back up your recovery key/i }),
  ).toBeVisible({ timeout: 30_000 });

  const recoveryKeyEl = page.locator("p.font-mono.text-sm.select-all");
  await expect(recoveryKeyEl).toBeVisible();
  const recoveryKey = (await recoveryKeyEl.innerText()).trim();
  expect(recoveryKey).toMatch(/^GW-/);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page
      .getByRole("button", { name: /Download Recovery Key \(\.txt\)/i })
      .click(),
  ]);
  expect(download.suggestedFilename()).toBe("gateward-recovery-key.txt");
  const downloadPath = await download.path();
  let downloadedKeyContents = "";
  if (downloadPath) {
    downloadedKeyContents = await fs.readFile(downloadPath, "utf8");
  }
  expect(downloadedKeyContents).toContain(recoveryKey);

  await page.locator("#signup-recovery-confirmed").check();
  await page.locator("#recovery-last4").fill(recoveryKey.slice(-4));

  await page
    .getByRole("button", { name: /Complete Account Setup/i })
    .click();

  await page.waitForURL(/\/app(?:\?.*)?$/, { timeout: 30_000 });
  await expect(page).toHaveURL(/\/app/);

  return {
    email,
    password,
    recoveryKey,
    downloadedKeyContents,
  };
}
