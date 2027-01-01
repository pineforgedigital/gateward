import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

test.describe("M24A: Resilient Chunked Transfers & Recipient UX Polish", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("retries transient chunk PUT on /app/send and recovers interrupted chunk GET on /d/[id]", async ({
    page,
    createGuardedContext,
  }) => {
    const email = uniqueEmail("resilient");
    createdEmails.push(email);
    await signUpViaUi(page, email, "PlaywrightResilient!2026#");

    // Simulate a single transient network drop on the first chunk PUT in /app/send.
    await page.addInitScript(() => {
      const originalFetch = window.fetch.bind(window);
      let putDropInjected = false;
      window.fetch = async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ): Promise<Response> => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const method = (
          init?.method ??
          (input instanceof Request ? input.method : "GET")
        ).toUpperCase();

        if (!putDropInjected && method === "PUT" && url.includes(":9000")) {
          putDropInjected = true;
          throw new TypeError("Failed to fetch");
        }
        return originalFetch(input, init);
      };
    });

    const secretText = `Resilient-E2E-Secret-${Date.now()}`;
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

    // Recipient context: verify missing #fragment recovery screen first
    const [baseWithoutFragment] = shareUrl.split("#");
    const { page: missingKeyPage } = await createGuardedContext();
    await missingKeyPage.goto(baseWithoutFragment!);
    await expect(
      missingKeyPage.getByRole("heading", {
        name: /This information can't be opened from this page/i,
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      missingKeyPage.getByText(/Need a new link from the sender\?/i),
    ).toBeVisible();
    await expect(
      missingKeyPage.getByRole("button", { name: /Copy request message/i }),
    ).toBeVisible();

    // New recipient context: exhaust initial chunk GET retries (5 fails -> 4 retries exhausted)
    // to exercise the "Retry remaining chunks" recovery path cleanly.
    const { page: recipientPage } = await createGuardedContext();
    await recipientPage.addInitScript(() => {
      const originalFetch = window.fetch.bind(window);
      let chunkGetFailuresRemaining = 5;
      window.fetch = async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ): Promise<Response> => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const method = (
          init?.method ??
          (input instanceof Request ? input.method : "GET")
        ).toUpperCase();

        if (
          chunkGetFailuresRemaining > 0 &&
          method === "GET" &&
          url.includes(":9000")
        ) {
          chunkGetFailuresRemaining -= 1;
          throw new TypeError("Failed to fetch");
        }
        return originalFetch(input, init);
      };
    });

    await recipientPage.goto(shareUrl);
    await recipientPage.getByRole("button", { name: /Open & view/i }).click();

    await expect(
      recipientPage.getByRole("heading", {
        name: /Your download paused before finishing/i,
      }),
    ).toBeVisible({ timeout: 30_000 });

    await recipientPage
      .getByRole("button", { name: /Retry remaining chunks/i })
      .click();

    await expect(
      recipientPage.getByRole("heading", { name: /Private message/i }),
    ).toBeVisible({ timeout: 20_000 });
    await recipientPage.getByRole("button", { name: /^Show$/i }).click();
    await expect(recipientPage.locator("pre")).toContainText(secretText);
  });

  test("renders calm Option A zero-oracle recovery cards with request helper on /d, /u, and /r", async ({
    createGuardedContext,
  }) => {
    const unknownId = "550e8400-e29b-41d4-a716-446655449999";
    const dummy32ByteFragment = "A".repeat(43);
    const { page } = await createGuardedContext();

    // Transfer unavailable (/d) with valid-shape #fragment key -> Option A zero-oracle card
    await page.goto(`/d/${unknownId}#${dummy32ByteFragment}`);
    await expect(
      page.getByRole("heading", { name: /No longer available/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText(/Need a new link from the sender\?/i),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Copy request message/i }),
    ).toBeVisible();

    // Dropbox unavailable (/u)
    await page.goto(`/u/${unknownId}`);
    await expect(
      page.getByRole("heading", { name: /No longer accepting files/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByRole("button", { name: /Copy request message/i }),
    ).toBeVisible();

    // Client Room unavailable (/r)
    await page.goto(`/r/${unknownId}`);
    await expect(
      page.getByRole("heading", {
        name: /This client room is no longer available/i,
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByRole("button", { name: /Copy request message/i }),
    ).toBeVisible();
  });
});
