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
  });
});
