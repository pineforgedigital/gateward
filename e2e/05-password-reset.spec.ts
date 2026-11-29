import fs from "node:fs/promises";
import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";
import {
  clearMailpit,
  extractResetPasswordUrl,
  waitForMailpitMessage,
} from "./helpers/mailpit";

test.describe("Flow 5: Password Reset Token Scrubbing (/reset-password)", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await clearMailpit().catch(() => undefined);
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("triggers reset email, scrubs token on /reset-password without losing it across Strict Mode, completes reset, and logs in", async ({
    page,
    createGuardedContext,
  }) => {
    await clearMailpit();

    const email = uniqueEmail("pwreset");
    const initialPassword = "PlaywrightResetOld!2026#";
    const newPassword = "PlaywrightResetNew!2026#";
    createdEmails.push(email);

    await signUpViaUi(page, email, initialPassword);

    // Use an unauthenticated context to request reset and open the link from Mailpit
    const { page: resetPage } = await createGuardedContext();
    await resetPage.goto("/recovery");

    await resetPage.getByRole("tab", { name: /Email reset/i }).click();
    await resetPage.locator("#email-reset-input").fill(email);
    await resetPage
      .getByRole("button", { name: /Send password reset email/i })
      .click();

    await expect(
      resetPage.getByText(/we sent a single-use reset link/i),
    ).toBeVisible({ timeout: 20_000 });

    const message = await waitForMailpitMessage(email, "reset");
    const resetUrl = extractResetPasswordUrl(message);
    expect(resetUrl).toContain("/reset-password#");

    await resetPage.goto(resetUrl);

    // Token validation must succeed even though URL hash/query is scrubbed immediately
    await expect(
      resetPage.getByRole("heading", { name: /Set a new password/i }),
    ).toBeVisible({ timeout: 20_000 });

    const locationParts = await resetPage.evaluate(() => ({
      pathname: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash,
    }));
    expect(locationParts.pathname).toBe("/reset-password");
    expect(locationParts.search).toBe("");
    expect(locationParts.hash).toBe("");

    await resetPage.locator("#reset-new-password").fill(newPassword);
    await resetPage.locator("#reset-confirm-password").fill(newPassword);
    await resetPage
      .getByRole("button", { name: /Generate fresh keys/i })
      .click();

    await expect(
      resetPage.getByRole("heading", { name: /Save your new Recovery Key/i }),
    ).toBeVisible({ timeout: 25_000 });

    const [download] = await Promise.all([
      resetPage.waitForEvent("download"),
      resetPage
        .getByRole("button", { name: /Download Recovery Key \(\.txt\)/i })
        .click(),
    ]);
    expect(download.suggestedFilename()).toBe("gateward-emergency-kit.txt");
    const downloadPath = await download.path();
    if (downloadPath) {
      const kitText = await fs.readFile(downloadPath, "utf8");
      expect(kitText).toContain("Recovery Key: GW-");
    }

    await resetPage.locator("#reset-kit-confirmed").check();
    await resetPage
      .getByRole("button", { name: /Complete password reset/i })
      .click();

    await expect(
      resetPage.getByRole("heading", {
        name: /Fresh account keys are active \(v2\)/i,
      }),
    ).toBeVisible({ timeout: 20_000 });

    await resetPage
      .getByRole("link", { name: /Sign in with new password/i })
      .click();
    await resetPage.waitForURL(/\/login/);

    await resetPage.locator("#login-email").fill(email);
    await resetPage.locator("#login-password").fill(newPassword);
    await resetPage
      .getByRole("button", { name: /Sign In with Password/i })
      .click();

    await resetPage.waitForURL(/\/app(?:\?.*)?$/, { timeout: 30_000 });
    await expect(resetPage).toHaveURL(/\/app/);
  });
});
