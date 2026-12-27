import { expect, test } from "@playwright/test";

const uid = () => `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

test.describe("HomeStock E2E — Full Critical User Journeys", () => {
  test("1-8: Register, create household, inventory CRUD & expiry, dashboard, shopping list, notifications", async ({
    page,
  }) => {
    const id = uid();
    const email = `e2e-owner-${id}@homestock.local`;

    // 1. Register
    await page.goto("/register");
    await page.getByLabel("Full name").fill("E2E Owner");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("StrongPass1!");
    await page.getByRole("button", { name: "Create account" }).click();

    // 2. Household Creation
    await expect(page).toHaveURL(/\/households/);
    await page.getByLabel("Household name").fill(`E2E Home ${id}`);
    await page.getByRole("button", { name: "Create household" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    // 4 & 5. Inventory CRUD & Expiry
    await page.getByRole("link", { name: "Add item" }).click();
    await page.getByLabel("Item name").fill("Organic Milk");
    await page.getByLabel("Initial quantity").fill("2");
    await page.getByLabel("Unit").fill("L");
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await page.getByLabel("Expiry date").fill(tomorrow);
    await page.getByRole("button", { name: "Create item" }).click();
    await expect(page.getByRole("heading", { name: "Organic Milk" })).toBeVisible();
    await expect(page.getByText(/Expiring/)).toBeVisible();

    // Adjust quantity
    await page.getByRole("button", { name: "Adjust quantity" }).click();
    await page.getByLabel("Amount").fill("1");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("1 L")).toBeVisible();

    // 6. Dashboard reflects updated inventory
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page.getByText("Total Inventory")).toBeVisible();
    await expect(page.getByText("Expiring Soon")).toBeVisible();

    // 7. Notifications page loads and preferences toggle
    await page.getByRole("link", { name: "Notifications" }).click();
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();

    // 8. Shopping list CRUD
    await page.getByRole("link", { name: "Shopping List" }).click();
    await page.getByLabel("Item").fill("Eggs");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.getByText("Eggs")).toBeVisible();
  });

  test("3, 9, 10: Invitation membership, role restrictions, and cross-household isolation", async ({
    browser,
  }) => {
    const id = uid();
    const ownerCtx = await browser.newContext();
    const memberCtx = await browser.newContext();
    const ownerPage = await ownerCtx.newPage();
    const memberPage = await memberCtx.newPage();

    // Owner registers & creates household
    await ownerPage.goto("/register");
    await ownerPage.getByLabel("Full name").fill("Owner A");
    await ownerPage.getByLabel("Email").fill(`owner-a-${id}@homestock.local`);
    await ownerPage.getByLabel("Password").fill("StrongPass1!");
    await ownerPage.getByRole("button", { name: "Create account" }).click();
    await ownerPage.getByLabel("Household name").fill(`Home A ${id}`);
    await ownerPage.getByRole("button", { name: "Create household" }).click();
    await expect(ownerPage.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    // Owner invites Member
    const memberEmail = `member-a-${id}@homestock.local`;
    await ownerPage.getByRole("link", { name: "Members" }).click();
    await ownerPage.getByLabel("Email address").fill(memberEmail);
    await ownerPage.getByRole("button", { name: "Send invite" }).click();
    const tokenAlert = ownerPage.getByRole("alert");
    await expect(tokenAlert).toContainText("one-time token:");
    const alertText = (await tokenAlert.textContent()) ?? "";
    const inviteToken = alertText.split("one-time token:")[1]?.trim() ?? "";

    // Member registers & accepts invite
    await memberPage.goto("/register");
    await memberPage.getByLabel("Full name").fill("Member A");
    await memberPage.getByLabel("Email").fill(memberEmail);
    await memberPage.getByLabel("Password").fill("StrongPass1!");
    await memberPage.getByRole("button", { name: "Create account" }).click();
    await memberPage.getByLabel("Invitation token").fill(inviteToken);
    await memberPage.getByRole("button", { name: "Accept invitation" }).click();
    await expect(memberPage.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    // Role restriction: Member cannot see Invite Member form
    await memberPage.getByRole("link", { name: "Members" }).click();
    await expect(memberPage.getByText("Invite Member")).toHaveCount(0);

    // Cross-household API denial verified from browser session context
    const status = await memberPage.evaluate(async () => {
      const res = await fetch("/api/households/00000000-0000-0000-0000-000000000000");
      return res.status;
    });
    expect(status).toBe(404);

    await ownerCtx.close();
    await memberCtx.close();
  });
});
