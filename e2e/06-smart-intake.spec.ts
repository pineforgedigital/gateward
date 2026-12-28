import fs from "node:fs/promises";
import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

test.describe("Flow 6: Smart Client Intake Hints & Browser Auto-Rename (/app/dropboxes -> /u/[id])", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("renders slot format hints, enforces mismatch warning override on /u/[id], and auto-renames decrypted downloads locally", async ({
    page,
    createGuardedContext,
  }) => {
    const email = uniqueEmail("smartintake");
    const password = "PlaywrightSmartIntake!2026#";
    createdEmails.push(email);
    await signUpViaUi(page, email, password);

    const dropboxTitle = `Playwright Smart Intake ${Date.now()}`;
    await page.goto("/app/dropboxes");

    await page.locator("#dropbox-title").fill(dropboxTitle);

    // Expand progressive disclosure drawer and configure a checklist slot with hints + rename pattern
    await page
      .getByRole("button", { name: /More upload & security options/i })
      .click();
    await page.getByRole("button", { name: /Add document$/i }).click();
    await page.getByLabel("Checklist slot #1 label").fill("Signed W-2");
    await page.getByRole("button", { name: /More options/i }).click();

    await page
      .locator("#slot-instructions-0")
      .fill("Please upload front and back as a clear PDF.");
    await page.locator("#slot-extensions-0").fill("pdf");
    await page
      .getByRole("button", { name: /Override filename format/i })
      .click();
    await page.locator("#slot-rename-0").fill("{slot}_{date}_{index}");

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

    // Unauthenticated guest visits /u/[id]: sees instructions/format badge, warns on .txt mismatch, overrides, and submits
    const { page: guestPage } = await createGuardedContext();
    await guestPage.goto(`/u/${dropboxId}`);

    await expect(
      guestPage.getByRole("heading", { name: dropboxTitle }),
    ).toBeVisible();
    await expect(
      guestPage.getByText("Please upload front and back as a clear PDF."),
    ).toBeVisible();
    await expect(guestPage.getByText("Accepted: .pdf")).toBeVisible();

    const plaintext = `Smart-Intake-Payload-${Date.now()}`;
    await guestPage
      .locator('input[data-slot-label="Signed W-2"]')
      .setInputFiles({
        name: "IMG_4417.txt",
        mimeType: "text/plain",
        buffer: Buffer.from(plaintext, "utf8"),
      });

    await expect(guestPage.getByText(/Expected \.pdf/i)).toBeVisible();
    const submitBtn = guestPage.getByRole("button", {
      name: /Send files for "Signed W-2"/i,
    });
    await expect(submitBtn).toBeDisabled();

    await guestPage.getByTestId("dropbox-format-override").check();
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    await expect(
      guestPage.getByRole("heading", { name: /Files encrypted & delivered/i }),
    ).toBeVisible({ timeout: 30_000 });

    // Sender reloads /app/dropboxes, unlocks vault keys in RAM, decrypts, and downloads under auto-renamed filename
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
    await expect(page.getByText("IMG_4417.txt")).toBeVisible();
    await expect(page.getByText("Saves as")).toBeVisible();
    await expect(
      page.getByText(/^signed_w_2_\d{4}-\d{2}-\d{2}_01\.txt$/),
    ).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /^Save file$/i }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(
      /^signed_w_2_\d{4}-\d{2}-\d{2}_01\.txt$/,
    );

    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    if (downloadPath) {
      const decryptedText = await fs.readFile(downloadPath, "utf8");
      expect(decryptedText).toBe(plaintext);
    }
  });
});
