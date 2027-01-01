import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

test.describe("Flow 2: Zero-Knowledge Send -> Reveal & #fragment Scrub", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("encrypts secret in /app/send, scrubs #fragment on /d/[id] without losing RAM key, and decrypts", async ({
    page,
    createGuardedContext,
  }) => {
    const email = uniqueEmail("send");
    createdEmails.push(email);
    await signUpViaUi(page, email, "PlaywrightSend!2026#");

    const secretText = `Gateward-StrictMode-Secret-${Date.now()}`;

    await page.goto("/app/send");
    await page.locator("#secret-textarea").fill(secretText);
    await page
      .getByRole("button", { name: /Create private link/i })
      .click();

    const linkOutput = page.locator("#magic-link-output");
    await expect(linkOutput).toBeVisible({ timeout: 30_000 });
    const shareUrl = await linkOutput.inputValue();
    expect(shareUrl).toContain("/d/");
    expect(shareUrl).toContain("#");

    // Open in a fresh unauthenticated browser context as the recipient
    const { page: recipientPage } = await createGuardedContext();
    await recipientPage.goto(shareUrl);

    await expect(
      recipientPage.getByRole("heading", {
        name: /Someone sent you a private message or files\./i,
      }),
    ).toBeVisible({ timeout: 20_000 });

    // Must not regress into "Full link needed" across React Strict Mode double-mount
    await expect(
      recipientPage.getByText(/Full link needed|Incomplete link/i),
    ).toHaveCount(0);

    // #fragment must be scrubbed from the address bar while cached in RAM
    const scrubbedHash = await recipientPage.evaluate(
      () => window.location.hash,
    );
    expect(scrubbedHash).toBe("");

    await recipientPage.getByRole("button", { name: /Open & view/i }).click();

    await expect(
      recipientPage.getByRole("heading", { name: /Private message/i }),
    ).toBeVisible({ timeout: 20_000 });

    await recipientPage.getByRole("button", { name: /^Show$/i }).click();
    await expect(recipientPage.locator("pre")).toContainText(secretText);
  });
});
