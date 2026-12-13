import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

test.describe("Flow 4: Exchange Room Guest Unlock (/r/[id]#<roomKey>)", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("preserves #<roomKey> across reload (P1-10) and exchanges encrypted notes between guest and host", async ({
    page,
    createGuardedContext,
  }) => {
    const email = uniqueEmail("room");
    const password = "PlaywrightRoom!2026#";
    createdEmails.push(email);
    await signUpViaUi(page, email, password);

    const roomTitle = `Playwright Client Room ${Date.now()}`;
    await page.goto("/app/rooms");

    await page.locator("#room-title").fill(roomTitle);
    await page.getByRole("button", { name: /Create private room/i }).click();

    await expect(
      page.getByText(/Room created\. Share this private room link/i),
    ).toBeVisible({ timeout: 20_000 });

    const shareUrlText = await page
      .locator("span.break-all.font-mono")
      .first()
      .innerText();
    const shareUrl = shareUrlText.trim();
    const parsedUrl = new URL(shareUrl);
    expect(parsedUrl.pathname).toMatch(/^\/r\/[0-9a-f-]{36}$/i);
    expect(parsedUrl.hash.length).toBeGreaterThan(10);

    // Guest opens /r/[id]#<roomKey> in an unauthenticated browser context
    const { page: guestPage } = await createGuardedContext();
    await guestPage.goto(shareUrl);

    await expect(
      guestPage.getByRole("heading", { name: roomTitle }),
    ).toBeVisible({ timeout: 20_000 });

    // Per P1-10: #roomKey remains in the URL across reload so multi-day rooms stay refreshable
    await guestPage.reload();
    await expect(
      guestPage.getByRole("heading", { name: roomTitle }),
    ).toBeVisible({ timeout: 20_000 });
    const hashAfterReload = await guestPage.evaluate(
      () => window.location.hash,
    );
    expect(hashAfterReload).toBe(parsedUrl.hash);

    // Guest sends an encrypted note
    const guestNote = `Guest encrypted note ${Date.now()}`;
    await guestPage.locator("#guest-room-note").fill(guestNote);
    await guestPage.getByRole("button", { name: /^Send note$/i }).click();
    await expect(guestPage.getByText(guestNote)).toBeVisible({
      timeout: 15_000,
    });

    // Host reloads /app/rooms, unlocks vault, opens room, and verifies decrypted guest note
    await page.reload();
    await page.getByRole("button", { name: /^Open room$/i }).first().click();

    const unlockPasswordInput = page.locator("#vault-unlock-password");
    await expect(unlockPasswordInput).toBeVisible({ timeout: 10_000 });
    await unlockPasswordInput.fill(password);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Unlock Vault$/i })
      .click();
    await expect(unlockPasswordInput).toBeHidden({ timeout: 20_000 });

    await page.getByRole("button", { name: /^Open room$/i }).first().click();
    await expect(
      page.getByRole("heading", { name: roomTitle }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(guestNote)).toBeVisible({ timeout: 15_000 });
  });
});
