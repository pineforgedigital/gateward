import fs from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { extractSixDigitOtp, waitForMailpitMessage } from "./mailpit";

export function uniqueEmail(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `e2e-pw-${prefix}-${Date.now()}-${rand}@gateward.dev`;
}

export interface SignedUpAccount {
  email: string;
  firstName: string;
  lastName: string;
  password: string;
  recoveryKey: string;
  downloadedKeyContents: string;
}

/**
 * Signs up a fresh Gateward account through the 3-step `/signup` UI:
 * Step 1 (Name & Email + PoW -> OTP email), Step 2 (6-digit OTP verification),
 * and Step 3 (browser X25519 keygen, PBKDF2 split keys, Recovery Key backup,
 * and atomic verification token consumption).
 */
export async function signUpViaUi(
  page: Page,
  email: string,
  password: string,
  firstName = "Jordan",
  lastName = "Taylor",
): Promise<SignedUpAccount> {
  await page.goto("/signup");

  // Step 1: Name & Email
  await page.locator("#signup-first-name").fill(firstName);
  await page.locator("#signup-last-name").fill(lastName);
  await page.locator("#signup-email").fill(email);

  await page
    .getByRole("button", { name: /Send Verification Code/i })
    .click();

  await expect(
    page.getByRole("heading", { name: /Check your inbox for a 6-digit code/i }),
  ).toBeVisible({ timeout: 20_000 });

  // Step 2: Fetch OTP from Mailpit & verify
  const otpEmail = await waitForMailpitMessage(email, "Verify your Gateward email");
  const otpCode = extractSixDigitOtp(otpEmail);

  await page.locator("#signup-otp").fill(otpCode);
  await page
    .getByRole("button", { name: /Verify Email & Continue/i })
    .click();

  await expect(
    page.getByRole("heading", { name: /Set your vault password/i }),
  ).toBeVisible({ timeout: 20_000 });

  // Step 3a: Password, ToS, & local keygen
  await page.locator("#signup-password").fill(password);
  await page.locator("#signup-confirm").fill(password);
  await page.locator("#signup-tos").check();

  await page
    .getByRole("button", { name: /Generate Keys & Continue/i })
    .click();

  // Step 3b: Mandatory Recovery Key backup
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

  const welcomeSplash = page.getByTestId("welcome-tour-splash");
  if ((await welcomeSplash.count()) > 0) {
    await expect(welcomeSplash).toBeVisible({ timeout: 10_000 });
    const nextButton = welcomeSplash.getByRole("button", { name: /^Next$/i });
    for (let i = 0; i < 10; i++) {
      if ((await nextButton.count()) === 0) break;
      await nextButton.click();
    }
    await welcomeSplash.getByRole("button", { name: /^Continue$/i }).click();
    await welcomeSplash
      .getByRole("button", { name: /Skip to workspace/i })
      .click();
    await expect(welcomeSplash).toHaveCount(0, { timeout: 10_000 });
  }

  return {
    email,
    firstName,
    lastName,
    password,
    recoveryKey,
    downloadedKeyContents,
  };
}
