import fs from "node:fs";
import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

// Minimal 1x1 PNG buffer (valid PNG decoded by Chromium Canvas 2D)
const SAMPLE_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("Flow 7: M23 In-Browser Document Power Tools & Hardened Viewing", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("packages multi-page redacted PDF, previews under Fence View with focus shield, and records stamped PDF attestation receipt", async ({
    page,
    createGuardedContext,
  }) => {
    const email = uniqueEmail("m23");
    createdEmails.push(email);
    await signUpViaUi(page, email, "PlaywrightM23!2026#");

    // 1. Multi-Page Redacted Document Packager on /app/send
    await page.goto("/app/send");
    await page.getByRole("tab", { name: /Upload files/i }).click();

    await page.locator("#transfer-file-input").setInputFiles([
      {
        name: "id-front.png",
        mimeType: "image/png",
        buffer: SAMPLE_PNG_BUFFER,
      },
      {
        name: "id-back.png",
        mimeType: "image/png",
        buffer: SAMPLE_PNG_BUFFER,
      },
    ]);

    await page.getByRole("button", { name: /Package as redacted PDF/i }).click();
    const redactionCanvas = page.getByTestId("multipage-redaction-canvas");
    await expect(redactionCanvas).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText(/Decoding page 1 locally in RAM/i),
    ).toBeHidden({ timeout: 15_000 });

    // Draw a redaction box on page 1
    const box = await redactionCanvas.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      const startX = box.x + box.width * 0.2;
      const startY = box.y + box.height * 0.2;
      const endX = box.x + box.width * 0.7;
      const endY = box.y + box.height * 0.6;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY);
      await page.mouse.up();
    }

    await expect(page.getByText(/1 redaction/i)).toBeVisible();
    await page.getByRole("button", { name: /Flatten & create PDF/i }).click();

    await expect(page.getByText("redacted-document.pdf")).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByText(/Redacted PDF · metadata stripped/i),
    ).toBeVisible();

    // 2. Enable Sign-Off Receipt + Watermark + Privacy Curtain
    await page
      .getByRole("button", { name: /Advanced security & compliance/i })
      .click();
    await page.locator("#transfer-attestation-switch").click();
    await page.locator("#transfer-watermark-switch").click();
    await page.locator("#transfer-fence-view-switch").click();

    await page
      .getByRole("button", { name: /Create private link/i })
      .click();

    const linkOutput = page.locator("#magic-link-output");
    await expect(linkOutput).toBeVisible({ timeout: 30_000 });
    const shareUrl = await linkOutput.inputValue();
    expect(shareUrl).toContain("/d/");
    expect(shareUrl).toContain("#");

    // 3. Recipient opens in fresh unauthenticated context -> Fence View + Stamped Attestation
    const { page: guestPage } = await createGuardedContext();
    await guestPage.goto(shareUrl);
    await guestPage.getByRole("button", { name: /Open & view/i }).click();

    await expect(
      guestPage.getByRole("heading", { name: /Your file is ready/i }),
    ).toBeVisible({ timeout: 20_000 });

    // Open Safe Preview -> Fence View active on packaged PDF
    await guestPage
      .getByRole("button", { name: /Safe preview \(nothing saved\)/i })
      .click();

    const fenceContainer = guestPage.getByTestId("fence-view-container");
    await expect(fenceContainer).toBeVisible({ timeout: 15_000 });
    await expect(fenceContainer).toHaveAttribute("data-fence-obscured", "false");
    const initialBandY = await fenceContainer.getAttribute("data-fence-band-y");
    expect(initialBandY).toBe("0.35");

    // ArrowDown shifts horizontal reading band
    await fenceContainer.focus();
    await guestPage.keyboard.press("ArrowDown");
    await expect(fenceContainer).toHaveAttribute("data-fence-band-y", "0.40");

    // Window blur obscures preview immediately; focus restores
    await guestPage.evaluate(() => {
      window.dispatchEvent(new Event("blur"));
    });
    await expect(fenceContainer).toHaveAttribute("data-fence-obscured", "true");
    await guestPage.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await expect(fenceContainer).toHaveAttribute("data-fence-obscured", "false");

    await guestPage.getByRole("button", { name: /Close preview/i }).click();

    // 4. Submit visual signature stamp attestation + download PDF & JSON receipts
    await guestPage
      .getByRole("checkbox", {
        name: /I confirm that I decrypted and reviewed/i,
      })
      .check();
    await guestPage.locator("#attest-signer-label").fill("Jane Doe, Partner");
    await guestPage.getByRole("button", { name: /Type initials/i }).click();
    await guestPage.locator("#attest-typed-initials").fill("J.D.");

    await guestPage
      .getByRole("button", { name: /Sign & Record Receipt/i })
      .click();

    await expect(
      guestPage.getByText(/Signed delivery confirmation recorded/i).first(),
    ).toBeVisible({ timeout: 20_000 });

    const pdfDownloadPromise = guestPage.waitForEvent("download");
    await guestPage
      .getByRole("button", { name: /Download PDF receipt/i })
      .first()
      .click();
    const pdfDownload = await pdfDownloadPromise;
    const pdfPath = await pdfDownload.path();
    expect(pdfPath).not.toBeNull();
    if (pdfPath) {
      const pdfHeader = fs.readFileSync(pdfPath).subarray(0, 8).toString("latin1");
      expect(pdfHeader.startsWith("%PDF-1.4")).toBe(true);
    }

    const jsonDownloadPromise = guestPage.waitForEvent("download");
    await guestPage.getByRole("button", { name: /Download JSON/i }).first().click();
    const jsonDownload = await jsonDownloadPromise;
    const jsonPath = await jsonDownload.path();
    expect(jsonPath).not.toBeNull();
    const receiptJsonText = jsonPath ? fs.readFileSync(jsonPath, "utf8") : "";
    expect(receiptJsonText).toContain("signature_sha256_hex");

    // 5. Verify signed JSON receipt offline on /verify
    await guestPage.goto("/verify");
    await guestPage
      .getByRole("tab", { name: /Ed25519 Receipt Verifier/i })
      .click();
    await guestPage
      .getByLabel("Signed Gateward Receipt JSON")
      .fill(receiptJsonText);
    await guestPage
      .getByRole("button", { name: /Verify Ed25519 Receipt Locally/i })
      .click();

    await expect(
      guestPage.getByText(/Ed25519 Signature Valid/i),
    ).toBeVisible({ timeout: 10_000 });
    await expect(guestPage.getByText(/sig_sha256:/i)).toBeVisible();
  });
});
