import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

const AUTHENTICATED_APP_ROUTES = [
  "/app",
  "/app/send",
  "/app/dropboxes",
  "/app/rooms",
  "/app/matters",
  "/app/contacts",
  "/app/audit",
  "/app/team",
  "/app/developer",
  "/app/billing",
  "/app/settings",
] as const;

const ERROR_BOUNDARY_PATTERN =
  /Application error|Unhandled Runtime Error|Internal Server Error|This page could not be found/i;

test.describe("Authenticated /app/* Route Render Smoke Check", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("renders every authenticated /app/* page with HTTP 200 and zero console/page/CSP errors", async ({
    page,
  }) => {
    const email = uniqueEmail("approutes");
    createdEmails.push(email);
    await signUpViaUi(page, email, "PlaywrightAppRoutes!2026#");

    for (const route of AUTHENTICATED_APP_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `${route} returned non-200`).toBe(200);

      const main = page.locator("main");
      await expect(main, `${route} <main> should be visible`).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        main.getByRole("heading").first(),
        `${route} should render a primary heading`,
      ).toBeVisible();

      const bodyText = await page.locator("body").innerText();
      expect(
        bodyText,
        `${route} rendered an unexpected error boundary`,
      ).not.toMatch(ERROR_BOUNDARY_PATTERN);
    }
  });

  test("renders all 11 workspace pages cleanly at 390x844 mobile viewport without horizontal overflow", async ({
    page,
  }) => {
    const email = uniqueEmail("appmobile");
    createdEmails.push(email);
    await signUpViaUi(page, email, "PlaywrightAppMobile!2026#");

    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of AUTHENTICATED_APP_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `${route} returned non-200`).toBe(200);
      await expect(page.locator("main")).toBeVisible({ timeout: 15_000 });

      const bodyText = await page.locator("body").innerText();
      expect(
        bodyText,
        `${route} rendered an unexpected error boundary on mobile`,
      ).not.toMatch(ERROR_BOUNDARY_PATTERN);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(
        overflow.scrollWidth,
        `${route} overflowed horizontally on 390x844 mobile viewport (scrollWidth=${overflow.scrollWidth}, innerWidth=${overflow.innerWidth})`,
      ).toBeLessThanOrEqual(overflow.innerWidth + 1);
    }
  });
});
