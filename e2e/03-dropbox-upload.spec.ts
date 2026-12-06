import fs from "node:fs/promises";
import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

test.describe("Flow 3: Accountless Client Dropbox Upload (/u/[id])", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("allows unauthenticated client upload on /u/[id] and sender decryption in /app/dropboxes", async ({
    page,
    createGuardedContext,
  }) => {
    const email = uniqueEmail("dropbox");
    const password = "PlaywrightDropbox!2026#";
    createdEmails.push(email);
    await signUpViaUi(page, email, password);

    const dropboxTitle = `Playwright Intake ${Date.now()}`;
    await page.goto("/app/dropboxes");

    await page.locator("#dropbox-title").fill(dropboxTitle);
    await page
      .getByRole("button", { name: /Create file request link/i })
      .click();

    await expect(page.getByText(dropboxTitle, { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    const idLabel = page.getByText(/^ID: [0-9a-f-]{36}$/i).first();
    await expect(idLabel).toBeVisible();
    const dropboxId = (await idLabel.innerText()).replace(/^ID:\s*/i, "").trim();
    expect(dropboxId).toMatch(/^[0-9a-f-]{36}$/i);

    // Unauthenticated client opens /u/[id] and uploads an encrypted file via Web Crypto + MinIO
    const { page: guestPage } = await createGuardedContext();
    await guestPage.goto(`/u/${dropboxId}`);

    await expect(
      guestPage.getByRole("heading", { name: dropboxTitle }),
    ).toBeVisible();

    const plaintext = `Gateward-Dropbox-Payload-${Date.now()}`;
    await guestPage.locator("#dropbox-file-input").setInputFiles({
      name: "client-doc.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(plaintext, "utf8"),
    });

    await guestPage
      .getByRole("button", { name: /Send files securely/i })
      .click();

    await expect(
      guestPage.getByRole("heading", { name: /Files encrypted & delivered/i }),
    ).toBeVisible({ timeout: 30_000 });

    // Sender reloads /app/dropboxes, unlocks vault keys in RAM, and decrypts the inbound file
    await page.reload();

    await page.getByLabel("Account password to unlock keys").fill(password);
    await page.getByRole("button", { name: /^Unlock keys$/i }).click();
    await expect(page.getByText(/Account keys unlocked/i)).toBeVisible({
      timeout: 20_000,
    });

    await page.getByRole("tab", { name: /Received Files/i }).click();
    await page
      .getByRole("button", { name: /Open & download/i })
      .first()
      .click();

    await expect(page.getByText(/Verified end-to-end/i)).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("client-doc.txt")).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /^Save file$/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("client-doc.txt");
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    if (downloadPath) {
      const decryptedText = await fs.readFile(downloadPath, "utf8");
      expect(decryptedText).toBe(plaintext);
    }
  });
});
