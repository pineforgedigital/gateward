import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

test.describe("Developer Console Recipes, Webhook Tester & Public Docs", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("renders Automation Recipes and updated CLI snippets in /app/developer and /docs", async ({
    page,
  }) => {
    const email = uniqueEmail("devrecipes");
    createdEmails.push(email);
    await signUpViaUi(page, email, "PlaywrightDevRecipes!2026#");

    await page.goto("/app/developer");
    await expect(
      page.getByRole("tab", { name: /Automation Recipes/i }),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByRole("tab", { name: /Automation Recipes/i }).click();
    await expect(
      page.getByRole("heading", { name: /Automation recipes/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Microsoft Teams Workflows/i }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Zapier Catch Hook/i }).click();
    await expect(page.getByText(/Catch Raw Hook/i).first()).toBeVisible();

    await page.getByRole("button", { name: /Pre-fill webhook events/i }).click();
    await expect(
      page.getByRole("heading", { name: /HMAC-Signed Webhooks/i }),
    ).toBeVisible();

    await page.getByRole("tab", { name: /CLI Quickstart/i }).click();
    await expect(page.getByText(/GATEWARD_URL/i).first()).toBeVisible();
    await expect(page.getByText(/gateward completion bash/i).first()).toBeVisible();

    await page.goto("/docs");
    await expect(
      page.getByRole("heading", {
        name: /Signed HMAC-SHA-256 webhooks & automation recipes/i,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(/gateward completion <bash\|zsh\|powershell\|fish>/i),
    ).toBeVisible();
    await expect(page.getByText(/gateward version \[--json\]/i)).toBeVisible();
  });
});
