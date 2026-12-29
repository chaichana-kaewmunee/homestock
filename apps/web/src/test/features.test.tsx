import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLocation } from "react-router-dom";
import { CalendarPage } from "../features/calendar/CalendarPage";
import { CategoriesPage } from "../features/categories/CategoriesPage";
import { InventoryListPage } from "../features/inventory/InventoryListPage";
import { ShoppingListPage } from "../features/shopping-list/ShoppingListPage";
import { AppProvider } from "../lib/context";

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="router-search">{loc.search}</div>;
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
});
