import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLocation } from "react-router-dom";
import { RoleRoute } from "../App";
import { BarcodeScannerModal } from "../components/BarcodeScannerModal";
import { CalendarPage } from "../features/calendar/CalendarPage";
import { CategoriesPage } from "../features/categories/CategoriesPage";
import { DashboardPage } from "../features/dashboard/DashboardPage";
import { InventoryFormPage } from "../features/inventory/InventoryFormPage";
import { InventoryListPage } from "../features/inventory/InventoryListPage";
import { NotificationsPage } from "../features/notifications/NotificationsPage";
import { ShoppingListPage } from "../features/shopping-list/ShoppingListPage";
import { AppProvider } from "../lib/context";
import { I18nProvider, useI18n } from "../lib/i18n";

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="router-search">{loc.search}</div>;
}

function I18nProbe() {
  const { t, toggleLocale } = useI18n();
  return (
    <button type="button" onClick={toggleLocale}>
      {t("nav.dashboard")}
    </button>
  );
}

function mockAuthenticatedFetch(
  extraHandler: (url: string, init?: RequestInit) => Response | Promise<Response> | null
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/v1/auth/me")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            user: {
              id: "user-1",
              name: "Owner User",
              email: "owner@example.com",
              isActive: true,
              createdAt: new Date().toISOString(),
            },
          },
        }),
        { status: 200 }
      );
    }
    if (url.endsWith("/api/v1/households")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: [
            {
              id: "hh-1",
              name: "Main Home",
              timezone: "Asia/Bangkok",
              expiringSoonDays: 7,
              role: "owner",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
        }),
        { status: 200 }
      );
    }
    const custom = extraHandler(url, init);
    if (custom) return custom;
    return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
  });
}

describe("Phase A-C Feature Components — Behavior", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("CategoriesPage: edits a category via modal and shows confirmation before deleting", async () => {
    let categoryName = "Beverages";
    const fetchSpy = mockAuthenticatedFetch((url, init) => {
      if (url.includes("/categories/cat-1") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { name: string };
        categoryName = body.name;
        return new Response(
          JSON.stringify({
            success: true,
            data: { id: "cat-1", householdId: "hh-1", name: categoryName, color: "#10b981", icon: "package" },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/categories") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              { id: "cat-1", householdId: "hh-1", name: categoryName, color: "#10b981", icon: "package", version: 3 },
            ],
          }),
          { status: 200 }
        );
      }
      return null;
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AppProvider>
          <CategoriesPage />
        </AppProvider>
      </MemoryRouter>
    );

    const editBtn = await screen.findByRole("button", { name: "Edit Beverages" });
    await user.click(editBtn);
    const editInput = within(screen.getByRole("dialog")).getByLabelText("Category name");
    await user.clear(editInput);
    await user.type(editInput, "Cold Drinks");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByText("Cold Drinks")).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/categories/cat-1"),
      expect.objectContaining({
        method: "PATCH",
        body: expect.stringContaining('"version":3'),
      })
    );

    // Clicking delete opens ConfirmDialog instead of deleting immediately
    await user.click(screen.getByRole("button", { name: "Delete Cold Drinks" }));
    expect(screen.getByRole("dialog")).toHaveTextContent('Delete "Cold Drinks"?');
  });

  it("ShoppingListPage: filters by status tabs and displays API error alerts", async () => {
    const fetchSpy = mockAuthenticatedFetch((url, init) => {
      if (url.includes("/shopping-list?status=purchased")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                id: "s-2",
                householdId: "hh-1",
                inventoryItemId: null,
                name: "Coffee Beans",
                quantity: 1,
                unit: "bag",
                status: "purchased",
                notes: null,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/shopping-list") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: "INTERNAL_SERVER_ERROR", message: "Database unavailable", details: [] },
          }),
          { status: 500 }
        );
      }
      if (url.includes("/shopping-list")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                id: "s-1",
                householdId: "hh-1",
                inventoryItemId: "inv-oat-1",
                inventoryItemName: "Pantry Oat Milk",
                name: "Oat Milk",
                quantity: 2,
                unit: "carton",
                status: "pending",
                notes: null,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return null;
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AppProvider>
          <ShoppingListPage />
        </AppProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Oat Milk")).toBeInTheDocument();
    });
    // DEF-12: renders linked pantry badge and requires confirmation before deleting
    expect(
      screen.getByRole("link", { name: "Linked: Pantry Oat Milk" })
    ).toHaveAttribute("href", "/inventory/inv-oat-1");

    await user.click(screen.getByRole("button", { name: "Delete Oat Milk" }));
    expect(screen.getByRole("dialog")).toHaveTextContent('Remove "Oat Milk"?');
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" })
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Purchased" }));
    await waitFor(() => {
      expect(screen.getByText("Coffee Beans")).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/shopping-list?status=purchased"),
      expect.anything()
    );

    await user.type(screen.getByRole("textbox", { name: "Item" }), "Sugar");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Database unavailable");
    });
    const postCall = fetchSpy.mock.calls.find(
      ([url, init]) =>
        String(url).includes("/shopping-list") && init?.method === "POST"
    );
    expect(postCall).toBeDefined();
    const sentHeaders = new Headers(postCall?.[1]?.headers);
    expect(sentHeaders.get("Idempotency-Key")).toBeTruthy();
  });

  it("DEF-12: CalendarPage displays truncation notice >2,000 items and InventoryListPage syncs filters to URL query params", async () => {
    mockAuthenticatedFetch((url) => {
      if (url.includes("/inventory/locations")) {
        return new Response(JSON.stringify({ success: true, data: ["Fridge"] }), {
          status: 200,
        });
      }
      if (url.includes("/categories")) {
        return new Response(JSON.stringify({ success: true, data: [] }), {
          status: 200,
        });
      }
      if (url.includes("/inventory")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [],
            meta: { page: 1, pageSize: 100, total: 2500, totalPages: 25 },
          }),
          { status: 200 }
        );
      }
      return null;
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter>
        <AppProvider>
          <CalendarPage />
        </AppProvider>
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/Showing the first 2,000 active inventory items/i)
    ).toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter initialEntries={["/inventory?expiryStatus=expired"]}>
        <AppProvider>
          <LocationProbe />
          <InventoryListPage />
        </AppProvider>
      </MemoryRouter>
    );

    expect(await screen.findByTestId("router-search")).toHaveTextContent(
      "?expiryStatus=expired"
    );

    await user.selectOptions(
      screen.getByLabelText("Filter by expiry status"),
      "expiring_soon"
    );
    await user.click(screen.getByRole("checkbox", { name: "Low stock only" }));

    await waitFor(() => {
      const qs = screen.getByTestId("router-search").textContent ?? "";
      expect(qs).toContain("expiryStatus=expiring_soon");
      expect(qs).toContain("lowStockOnly=true");
    });
  });

  it("0006 & Enhancements: Dashboard value/trends/restock, Worker status panel, BarcodeScannerModal fallback, and i18n toggle", async () => {
    const fetchSpy = mockAuthenticatedFetch((url, init) => {
      if (url.includes("/inventory/restock-to-shopping-list") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ success: true, data: { addedCount: 2, skippedCount: 1 } }),
          { status: 200 }
        );
      }
      if (url.includes("/dashboard")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              totalInventory: 5,
              expiringSoon: 1,
              expiredItems: 1,
              lowStock: 1,
              shoppingListPending: 0,
              unreadNotifications: 2,
              totalStockValue: 450.5,
              expiredStockValue: 75.25,
              monthlyTrends: [
                { month: "2026-07", addedValue: 100, wasteValue: 0 },
                { month: "2026-08", addedValue: 150, wasteValue: 20 },
                { month: "2026-09", addedValue: 0, wasteValue: 0 },
                { month: "2026-10", addedValue: 200, wasteValue: 10 },
                { month: "2026-11", addedValue: 50, wasteValue: 0 },
                { month: "2026-12", addedValue: 300, wasteValue: 75.25 },
              ],
              recentActivity: [],
              timezone: "Asia/Bangkok",
              todayLocal: "2026-12-29",
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/notifications/worker-status")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              pending: 3,
              processing: 1,
              failed: 0,
              recentFailures: [],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/notification-preferences")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              id: "pref-1",
              householdId: "hh-1",
              userId: "user-1",
              expiringSoonEnabled: true,
              expiredEnabled: true,
              lowStockEnabled: true,
              updatedAt: new Date().toISOString(),
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/notifications?")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [],
            meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 },
          }),
          { status: 200 }
        );
      }
      return null;
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter>
        <I18nProvider>
          <AppProvider>
            <DashboardPage />
          </AppProvider>
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("450.50")).toBeInTheDocument();
    expect(screen.getByText("75.25")).toBeInTheDocument();
    expect(
      screen.getByRole("img", {
        name: "Monthly added stock value and expired waste trend bar chart",
      })
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Restock low/expired" }));
    expect(
      await screen.findByText(/Added 2 item\(s\) to shopping list \(1 already pending\)\./)
    ).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/households/hh-1/inventory/restock-to-shopping-list"),
      expect.objectContaining({ method: "POST" })
    );
    unmount();

    const { unmount: unmountNotif } = render(
      <MemoryRouter>
        <AppProvider>
          <NotificationsPage />
        </AppProvider>
      </MemoryRouter>
    );
    expect(await screen.findByText("Notification worker status")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();
    unmountNotif();

    const onDetected = vi.fn();
    const onClose = vi.fn();
    const { unmount: unmountScanner } = render(
      <BarcodeScannerModal open onClose={onClose} onDetected={onDetected} />
    );
    const barcodeInput = screen.getByLabelText("Or enter barcode manually");
    await user.type(barcodeInput, "8850123456789");
    await user.click(screen.getByRole("button", { name: /use barcode/i }));
    expect(onDetected).toHaveBeenCalledWith("8850123456789");
    expect(onClose).toHaveBeenCalled();
    unmountScanner();

    render(
      <I18nProvider>
        <I18nProbe />
      </I18nProvider>
    );
    const langBtn = screen.getByRole("button", { name: "Dashboard" });
    await user.click(langBtn);
    expect(screen.getByRole("button", { name: "แดชบอร์ด" })).toBeInTheDocument();
  });

  it("InventoryFormPage: auto-fills item name from barcode lookup", async () => {
    mockAuthenticatedFetch((url) => {
      if (url.includes("/categories")) {
        return new Response(JSON.stringify({ success: true, data: [] }), {
          status: 200,
        });
      }
      if (url.includes("/inventory/barcode-lookup/8850123456789")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              found: true,
              barcode: "8850123456789",
              name: "Organic Soy Milk",
              brand: "ThaiFarm",
              quantityText: "1 L",
              source: "openfoodfacts",
            },
          }),
          { status: 200 }
        );
      }
      return null;
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/inventory/new"]}>
        <AppProvider>
          <InventoryFormPage />
        </AppProvider>
      </MemoryRouter>
    );

    const barcodeInput = await screen.findByLabelText("Barcode");
    await user.type(barcodeInput, "8850123456789");
    await user.click(screen.getByRole("button", { name: "Auto-fill" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Item name")).toHaveValue("Organic Soy Milk");
    });
    expect(
      screen.getByText("Found: Organic Soy Milk (ThaiFarm) [openfoodfacts]")
    ).toBeInTheDocument();
  });

  it("RoleRoute: displays Access denied view when member lacks permission", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: "user-m",
                name: "Member User",
                email: "member@example.com",
                isActive: true,
                createdAt: new Date().toISOString(),
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/households")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                id: "hh-m",
                name: "Member Home",
                timezone: "Asia/Bangkok",
                expiringSoonDays: 7,
                role: "member",
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
      });
    });

    render(
      <MemoryRouter initialEntries={["/categories"]}>
        <AppProvider>
          <RoleRoute allowed={["owner", "admin"]}>
            <div>Protected Admin Content</div>
          </RoleRoute>
        </AppProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("Access denied")).toBeInTheDocument();
    expect(
      screen.queryByText("Protected Admin Content")
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to dashboard" })
    ).toHaveAttribute("href", "/");
  });
});
