import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CategoriesPage } from "../features/categories/CategoriesPage";
import { ShoppingListPage } from "../features/shopping-list/ShoppingListPage";
import { AppProvider } from "../lib/context";

function mockAuthenticatedFetch(
  extraHandler: (url: string, init?: RequestInit) => Response | Promise<Response> | null
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/auth/me")) {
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
    if (url.endsWith("/api/households")) {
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
              { id: "cat-1", householdId: "hh-1", name: categoryName, color: "#10b981", icon: "package" },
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

    await waitFor(() => {
      expect(screen.getByText("Beverages")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Edit Beverages" }));
    const editInput = within(screen.getByRole("dialog")).getByLabelText("Category name");
    await user.clear(editInput);
    await user.type(editInput, "Cold Drinks");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByText("Cold Drinks")).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/categories/cat-1"),
      expect.objectContaining({ method: "PATCH" })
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
                inventoryItemId: null,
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
  });
});
