import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const uid = () => `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://homestock:homestock_test_password@localhost:55432/homestock_test";

// HS-01: E2E environments do not configure an outbound email provider, so verify
// the test member's email directly in the disposable test DB before accept.
function markEmailVerifiedInTestDb(email: string): void {
  execFileSync(
    "bun",
    [
      "-e",
      "import postgres from 'postgres'; const sql = postgres(process.env.TEST_DATABASE_URL); await sql.unsafe('UPDATE users SET email_verified_at = NOW() WHERE email = $1', [process.argv[1]]); await sql.end();",
      email,
    ],
    {
      cwd: "apps/api",
      env: { ...process.env, TEST_DATABASE_URL: TEST_DB_URL },
      stdio: "pipe",
    }
  );
}

test.describe("HomeStock E2E — Full Real-Stack Verification", () => {
  test("Error handling: rejects invalid login credentials and protects routes", async ({
    page,
  }) => {
    // Unauthenticated root redirects to /login
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);

    // Invalid credentials show accessible error alert
    await page.getByLabel("Email").fill(`nonexistent-${uid()}@homestock.local`);
    await page.getByLabel("Password").fill("WrongPass123!");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Invalid email or password"
    );
  });

  test("Happy path & error cases: register, create household, inventory CRUD, expiry, adjust, archive confirmation, dashboard, notifications, shopping list, logout", async ({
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
    await expect(
      page.getByRole("heading", { name: "Dashboard" })
    ).toBeVisible();

    // 3. Create Inventory Item with Tomorrow Expiry Date
    await page.getByRole("link", { name: "Add item" }).click();
    await page.getByLabel("Item name").fill("Organic Milk");
    await page.getByLabel("Storage location").fill("Fridge");
    await page.getByLabel("Initial quantity").fill("2");
    await page.getByLabel("Unit", { exact: true }).fill("L");
    // Compute tomorrow in the household's default Asia/Bangkok timezone
    // so the test never flakes near UTC midnight (when Bangkok is already the next day).
    const tomorrow = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Bangkok",
    }).format(new Date(Date.now() + 86_400_000));
    await page.getByLabel("Expiry date").fill(tomorrow);
    await page.getByRole("button", { name: "Create item" }).click();

    await expect(
      page.getByRole("heading", { name: "Organic Milk" })
    ).toBeVisible();
    await expect(page.getByText(/Expiring/)).toBeVisible();
    await expect(page.getByText("2 L")).toBeVisible();

    // 4. Negative business rule check: cannot consume more than available stock (3 > 2)
    await page.getByRole("button", { name: "Adjust quantity" }).click();
    await page.getByLabel("Amount").fill("3");
    await page.getByRole("button", { name: "Update quantity" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Cannot reduce quantity below 0"
    );

    // 5. Valid quantity adjustment (consume 1 -> remaining 1 L)
    await page.getByLabel("Amount").fill("1");
    await page.getByRole("button", { name: "Update quantity" }).click();
    await expect(page.getByText("1 L", { exact: true })).toBeVisible();

    // 6. Dashboard reflects updated inventory & Needs attention banner
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page.getByText("Total items")).toBeVisible();
    await expect(page.getByText("Expiring soon", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Needs attention in your pantry")
    ).toBeVisible();

    // 7. Inventory list search + Archive via ConfirmDialog
    await page.getByRole("link", { name: "Inventory" }).click();
    await page.getByLabel("Search inventory").fill("Organic");
    await expect(
      page.getByRole("table").getByRole("link", { name: "Organic Milk" })
    ).toBeVisible();
    await page
      .getByRole("table")
      .getByRole("link", { name: "Organic Milk" })
      .click();
    await page.getByRole("button", { name: "Archive" }).click();
    await expect(page.getByRole("dialog")).toContainText(
      'Archive "Organic Milk"?'
    );
    await page.getByRole("button", { name: "Archive item" }).click();
    await expect(page).toHaveURL(/\/inventory$/);

    // 8. Notifications page & preference toggle
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Notifications" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Notifications" })
    ).toBeVisible();
    const lowStockCheckbox = page.getByRole("checkbox", { name: "Low stock" });
    await expect(lowStockCheckbox).toBeChecked();
    await lowStockCheckbox.click();
    await expect(lowStockCheckbox).not.toBeChecked();

    // 9. Shopping list add, filter, check, delete
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Shopping list" })
      .click();
    await page.getByRole("textbox", { name: "Item" }).fill("Free-range Eggs");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.getByText("Free-range Eggs")).toBeVisible();
    await page.getByRole("tab", { name: "Pending" }).click();
    await expect(page.getByText("Free-range Eggs")).toBeVisible();
    await page
      .getByRole("button", { name: "Mark Free-range Eggs as purchased" })
      .click();
    await expect(page.getByText("Free-range Eggs")).toHaveCount(0);
    await page.getByRole("tab", { name: "Purchased" }).click();
    await expect(page.getByText("Free-range Eggs")).toBeVisible();
    await page
      .getByRole("button", { name: "Delete Free-range Eggs" })
      .click();
    await expect(page.getByRole("dialog")).toContainText(
      'Remove "Free-range Eggs"?'
    );
    await page.getByRole("button", { name: "Remove item" }).click();
    await expect(page.getByText("Free-range Eggs")).toHaveCount(0);

    // 10. Sign out & verify session revoked
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
  });

  test("Multi-user authorization & tenant isolation: invitation single-use, RBAC enforcement, and real cross-household denial", async ({
    browser,
  }) => {
    const id = uid();
    const ownerCtx = await browser.newContext();
    const memberCtx = await browser.newContext();
    const outsiderCtx = await browser.newContext();
    const ownerPage = await ownerCtx.newPage();
    const memberPage = await memberCtx.newPage();
    const outsiderPage = await outsiderCtx.newPage();

    try {
      // Owner A registers & creates Household A
      await ownerPage.goto("/register");
      await ownerPage.getByLabel("Full name").fill("Owner A");
      await ownerPage.getByLabel("Email").fill(`owner-a-${id}@homestock.local`);
      await ownerPage.getByLabel("Password").fill("StrongPass1!");
      await ownerPage.getByRole("button", { name: "Create account" }).click();
      await ownerPage.getByLabel("Household name").fill(`Home A ${id}`);
      await ownerPage.getByRole("button", { name: "Create household" }).click();
      await expect(
        ownerPage.getByRole("heading", { name: "Dashboard" })
      ).toBeVisible();

      // Extract real Household A UUID from API
      const householdAId = await ownerPage.evaluate(async () => {
        const res = await fetch("/api/households", { credentials: "include" });
        const json = (await res.json()) as { data: Array<{ id: string }> };
        return json.data[0]?.id ?? "";
      });
      expect(householdAId).toMatch(/^[0-9a-f-]{36}$/);

      // Owner A invites Member B
      const memberEmail = `member-a-${id}@homestock.local`;
      await ownerPage.getByRole("link", { name: "Members", exact: true }).click();
      await ownerPage.getByLabel("Email address").fill(memberEmail);
      await ownerPage.getByRole("button", { name: "Send invite" }).click();
      const tokenAlert = ownerPage.getByRole("alert");
      await expect(tokenAlert).toContainText("one-time token:");
      const alertText = (await tokenAlert.textContent()) ?? "";
      const inviteToken = alertText.split("one-time token:")[1]?.trim() ?? "";
      expect(inviteToken.length).toBeGreaterThan(20);

      // Outsider C registers & creates Household B — attempts to steal Member B's invite token (email mismatch -> 403)
      await outsiderPage.goto("/register");
      await outsiderPage.getByLabel("Full name").fill("Outsider C");
      await outsiderPage
        .getByLabel("Email")
        .fill(`outsider-c-${id}@homestock.local`);
      await outsiderPage.getByLabel("Password").fill("StrongPass1!");
      await outsiderPage
        .getByRole("button", { name: "Create account" })
        .click();
      await outsiderPage.getByLabel("Invitation token").fill(inviteToken);
      await outsiderPage
        .getByRole("button", { name: "Accept invitation" })
        .click();
      await expect(outsiderPage.getByRole("alert")).toContainText(
        "different email address"
      );

      // Outsider C creates their own Household B
      await outsiderPage.getByLabel("Household name").fill(`Home B ${id}`);
      await outsiderPage
        .getByRole("button", { name: "Create household" })
        .click();
      await expect(
        outsiderPage.getByRole("heading", { name: "Dashboard" })
      ).toBeVisible();

      // Member B registers & accepts their valid invitation
      await memberPage.goto("/register");
      await memberPage.getByLabel("Full name").fill("Member B");
      await memberPage.getByLabel("Email").fill(memberEmail);
      await memberPage.getByLabel("Password").fill("StrongPass1!");
      await memberPage.getByRole("button", { name: "Create account" }).click();
      await expect(memberPage).toHaveURL(/\/households/);
      markEmailVerifiedInTestDb(memberEmail);
      await memberPage.getByLabel("Invitation token").fill(inviteToken);
      await memberPage
        .getByRole("button", { name: "Accept invitation" })
        .click();
      await expect(
        memberPage.getByRole("heading", { name: "Dashboard" })
      ).toBeVisible();

      // Replaying the consumed single-use token is rejected with 409
      const replayStatus = await memberPage.evaluate(async (tok) => {
        const res = await fetch("/api/invitations/accept", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
          },
          credentials: "include",
          body: JSON.stringify({ token: tok }),
        });
        return res.status;
      }, inviteToken);
      expect(replayStatus).toBe(409);

      // RBAC UI & backend check: Member B has no Invite form and receives 403 on admin endpoints
      await memberPage.getByRole("link", { name: "Members", exact: true }).click();
      await expect(memberPage.getByText("Invite Member")).toHaveCount(0);
      const memberForbiddenStatus = await memberPage.evaluate(async (hhId) => {
        const res = await fetch(`/api/households/${hhId}/audit-logs`, {
          credentials: "include",
        });
        return res.status;
      }, householdAId);
      expect(memberForbiddenStatus).toBe(403);

      // Real Cross-Household Access Denial: Outsider C attempting to read or mutate Household A receives 404
      const crossTenantResults = await outsiderPage.evaluate(async (hhId) => {
        const getHh = await fetch(`/api/households/${hhId}`, {
          credentials: "include",
        });
        const getInv = await fetch(`/api/households/${hhId}/inventory`, {
          credentials: "include",
        });
        const postItem = await fetch(`/api/households/${hhId}/inventory`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
          },
          credentials: "include",
          body: JSON.stringify({
            name: "Intruder Item",
            location: "Pantry",
            quantity: 1,
            unit: "pcs",
          }),
        });
        return [getHh.status, getInv.status, postItem.status];
      }, householdAId);
      expect(crossTenantResults).toEqual([404, 404, 404]);
    } finally {
      await ownerCtx.close();
      await memberCtx.close();
      await outsiderCtx.close();
    }
  });

  test("Phase A-C workflows: category edit, location filter, quick consume, shopping link, archive/restore, and member RBAC management", async ({
    browser,
  }) => {
    const id = uid();
    const ownerCtx = await browser.newContext();
    const memberCtx = await browser.newContext();
    const ownerPage = await ownerCtx.newPage();
    const memberPage = await memberCtx.newPage();

    try {
      const ownerEmail = `p2-owner-${id}@example.com`;
      const memberEmail = `p2-member-${id}@example.com`;

      // Owner registers and creates household
      await ownerPage.goto("/register");
      await ownerPage.getByLabel("Full name").fill("Phase2 Owner");
      await ownerPage.getByLabel("Email").fill(ownerEmail);
      await ownerPage.getByLabel("Password").fill("StrongPass1!");
      await ownerPage.getByRole("button", { name: "Create account" }).click();
      await ownerPage.getByLabel("Household name").fill(`Phase2 Home ${id}`);
      await ownerPage.getByRole("button", { name: "Create household" }).click();
      await expect(ownerPage.getByRole("heading", { name: "Dashboard" })).toBeVisible();

      // 1. Category create & edit modal (PATCH)
      await ownerPage.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Categories" }).click();
      await ownerPage.getByLabel("Category name").fill("Snacks");
      await ownerPage.getByRole("button", { name: "Add", exact: true }).click();
      await expect(ownerPage.getByText("Snacks")).toBeVisible();
      await ownerPage.getByRole("button", { name: "Edit Snacks" }).click();
      const editDialog = ownerPage.getByRole("dialog");
      await editDialog.getByLabel("Category name").fill("Pantry Snacks");
      await editDialog.getByRole("button", { name: "Save changes" }).click();
      await expect(ownerPage.getByText("Pantry Snacks")).toBeVisible();

      // 2. Inventory create, location filter, quick consume, add to shopping list
      await ownerPage.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Inventory" }).click();
      await ownerPage.getByRole("link", { name: "Add item" }).click();
      await ownerPage.getByLabel("Item name").fill("Green Tea");
      await ownerPage.getByLabel("Location").fill("TopCabinet");
      await ownerPage.getByLabel("Quantity").fill("3");
      await ownerPage.getByLabel("Unit", { exact: true }).fill("boxes");
      await ownerPage.getByRole("button", { name: "Create item" }).click();
      await expect(ownerPage.getByRole("heading", { name: "Green Tea" })).toBeVisible();

      await ownerPage.getByRole("button", { name: "Consume 1" }).click();
      await expect(ownerPage.getByText("2 boxes")).toBeVisible();
      await ownerPage.getByRole("button", { name: "To shopping list" }).click();
      await expect(ownerPage.getByText('Added "Green Tea" to your shopping list.')).toBeVisible();

      // Verify item appears in Shopping List with linked pantry badge
      await ownerPage.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Shopping list" }).click();
      await expect(ownerPage.getByRole("heading", { name: "Shopping List", exact: true })).toBeVisible();
      await expect(ownerPage.getByText("Green Tea", { exact: true })).toBeVisible();
      await expect(ownerPage.getByRole("link", { name: "Linked: Green Tea" })).toBeVisible();

      // Location filter & Archive/Restore flow
      await ownerPage.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Inventory" }).click();
      await ownerPage.getByLabel("Filter by location").selectOption("TopCabinet");
      const table = ownerPage.getByRole("table");
      await expect(table.getByRole("link", { name: "Green Tea" })).toBeVisible();
      await table.getByRole("link", { name: "Green Tea" }).click();
      await ownerPage.getByRole("button", { name: "Archive" }).click();
      await ownerPage.getByRole("button", { name: "Archive item" }).click();
      await expect(ownerPage).toHaveURL(/\/inventory$/);

      await ownerPage.getByRole("checkbox", { name: "Show archived" }).click();
      await expect(table.getByText("Archived", { exact: true })).toBeVisible();
      await table.getByRole("button", { name: "Restore" }).click();
      await expect(ownerPage.getByText('Restored "Green Tea".')).toBeVisible();

      // 3. Member invite -> role update (member -> admin) -> remove via ConfirmDialog
      await ownerPage.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Members" }).click();
      await ownerPage.getByLabel("Email address").fill(memberEmail);
      await ownerPage.getByRole("button", { name: "Send invite" }).click();
      const inviteBanner = await ownerPage.getByText(/Share this one-time token:/).textContent();
      const token = inviteBanner?.split(":").pop()?.trim() ?? "";
      expect(token.length).toBeGreaterThan(20);

      await memberPage.goto("/register");
      await memberPage.getByLabel("Full name").fill("Phase2 Member");
      await memberPage.getByLabel("Email").fill(memberEmail);
      await memberPage.getByLabel("Password").fill("StrongPass1!");
      await memberPage.getByRole("button", { name: "Create account" }).click();
      await expect(memberPage).toHaveURL(/\/households/);
      markEmailVerifiedInTestDb(memberEmail);
      await memberPage.getByLabel("Invitation token").fill(token);
      await memberPage.getByRole("button", { name: "Accept invitation" }).click();
      await expect(memberPage.getByRole("heading", { name: "Dashboard" })).toBeVisible();

      await ownerPage.reload();
      await expect(ownerPage.getByRole("heading", { name: "Members & Invitations" })).toBeVisible();
      await ownerPage.getByLabel("Role for Phase2 Member").selectOption("admin");
      await expect(ownerPage.getByText("Updated Phase2 Member's role to admin.")).toBeVisible();

      await ownerPage.getByRole("button", { name: "Remove Phase2 Member" }).click();
      await ownerPage.getByRole("button", { name: "Remove member" }).click();
      await expect(ownerPage.getByText("Removed Phase2 Member from the household.")).toBeVisible();
    } finally {
      await Promise.allSettled([ownerCtx.close(), memberCtx.close()]);
    }
  });

  test("HS-02 & HS-09: no securitypolicyviolation or unexpected console.error across /login, Dashboard, Categories, and BarcodeScannerModal", async ({
    page,
  }) => {
    const cspViolations: string[] = [];
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    await page.addInitScript(() => {
      (window as unknown as { __cspViolations: string[] }).__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (ev) => {
        (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
          `${ev.violatedDirective}: ${ev.blockedURI}`
        );
      });
    });

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        // Ignore expected unauthenticated 401 probe on initial /login load
        if (text.includes("401 (Unauthorized)")) return;
        consoleErrors.push(text);
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 1. /login
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /Sign in/i })).toBeVisible();

    // 2. Register & create household -> Dashboard (/)
    const id = uid();
    await page.goto("/register");
    await page.getByLabel("Full name").fill("CSP Tester");
    await page.getByLabel("Email").fill(`csp-${id}@homestock.local`);
    await page.getByLabel("Password").fill("StrongPass1!");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/households/);
    await page.getByLabel("Household name").fill(`CSP Home ${id}`);
    await page.getByRole("button", { name: "Create household" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    // 3. Categories (/categories)
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Categories" })
      .click();
    await expect(page.getByRole("heading", { name: "Categories" })).toBeVisible();

    // 4. BarcodeScannerModal on /inventory/new
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Inventory" })
      .click();
    await page.getByRole("link", { name: "Add item" }).click();
    await page.getByRole("button", { name: /Scan barcode/i }).click();
    await expect(page.getByRole("dialog")).toContainText(/Scan barcode/i);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    const collected = await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? []
    );
    cspViolations.push(...collected);

    expect(cspViolations, "Unexpected CSP violations").toEqual([]);
    expect(pageErrors, "Unexpected page errors").toEqual([]);
    expect(consoleErrors, "Unexpected console.error messages").toEqual([]);
  });
});
