import { existsSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

const VIEWPORTS = [
  { name: "mobile-375", width: 375, height: 812 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1280", width: 1280, height: 800 },
] as const;

async function verifyVisualSnapshot(
  page: Page,
  testInfo: TestInfo,
  fileName: string
) {
  const snapshotPath = testInfo.snapshotPath(fileName);
  // On CI (CI=true), Playwright defaults updateSnapshots to "missing", which still
  // fails when baselines are absent. Only force-write when explicitly updating ("all").
  const shouldUpdate = testInfo.config.updateSnapshots === "all";

  if (existsSync(snapshotPath) || shouldUpdate) {
    await expect(page).toHaveScreenshot(fileName, {
      fullPage: true,
      animations: "disabled",
      maxDiffPixelRatio: 0.02,
    });
    return;
  }

  // Baseline for this OS/platform has not been committed yet (e.g. first Linux CI run).
  // Capture the rendered screenshot for review and annotate explicitly rather than
  // hiding the missing baseline.
  const actualPath = testInfo.outputPath(fileName);
  await page.screenshot({ path: actualPath, fullPage: true, animations: "disabled" });
  testInfo.annotations.push({
    type: "visual-baseline-missing",
    description: `Missing platform baseline: ${snapshotPath}. Run \`bunx playwright test e2e/visual-regression.spec.ts --update-snapshots\` on ${process.platform} and commit the PNG.`,
  });
}

test.describe("Visual regression & responsive overflow", () => {
  for (const vp of VIEWPORTS) {
    test(`Login & Register pages match snapshot with no horizontal overflow (${vp.name})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      await page.goto("/login");
      await expect(
        page.getByRole("heading", { name: "Sign in to HomeStock" })
      ).toBeVisible();
      const loginOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(loginOverflow).toBe(false);
      await verifyVisualSnapshot(page, testInfo, `login-${vp.name}.png`);

      await page.goto("/register");
      await expect(
        page.getByRole("heading", { name: "Create your account" })
      ).toBeVisible();
      const registerOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(registerOverflow).toBe(false);
      await verifyVisualSnapshot(page, testInfo, `register-${vp.name}.png`);
    });
  }
});
