import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

test.describe("Flow 1: Signup & Mandatory Recovery Key", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("completes /signup with browser X25519 keygen, recovery key download, and lands in /app", async ({
    page,
  }) => {
    const email = uniqueEmail("signup");
    createdEmails.push(email);

    const account = await signUpViaUi(page, email, "PlaywrightSignup!2026#");

    expect(account.recoveryKey).toMatch(/^GW-/);
    expect(account.downloadedKeyContents).toContain(account.recoveryKey);
    expect(account.downloadedKeyContents).toContain(email);

    await expect(page).toHaveURL(/\/app(?:\?.*)?$/);
    await expect(
      page.getByRole("link", { name: /Send/i }).first(),
    ).toBeVisible();

    // Verify Step 1 already-registered email prompt + one-click /login?email= prefill
    await page.context().clearCookies();
    await page.goto("/signup");
    await page.locator("#signup-first-name").fill("Jordan");
    await page.locator("#signup-last-name").fill("Taylor");
    await page.locator("#signup-email").fill(email);
    await page.getByRole("button", { name: /Send Verification Code/i }).click();

    const signInLink = page.getByRole("link", {
      name: /Sign in with this email/i,
    });
    await expect(signInLink).toBeVisible({ timeout: 20_000 });
    await signInLink.click();

    await expect(page).toHaveURL(/\/login\?email=/);
    await expect(page.locator("#login-email")).toHaveValue(email);
  });
});
