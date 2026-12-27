import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InventoryFormPage } from "../features/inventory/InventoryFormPage";
import { MovementsPage } from "../features/inventory-movements/MovementsPage";
import { AppProvider } from "../lib/context";

function baseAuthResponse(url: string): Response | null {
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
  return null;
}

describe("MovementsPage — Loading, Error, Labels, and Empty State", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("shows loading skeleton while fetching, then renders human-readable MOVEMENT_LABELS", async () => {
    let resolveMovements!: (res: Response) => void;
    const movementsPromise = new Promise<Response>((resolve) => {
      resolveMovements = resolve;
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const base = baseAuthResponse(url);
      if (base) return base;
      if (url.includes("/movements")) {
        return movementsPromise;
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    });

    const { container } = render(
      <MemoryRouter>
        <AppProvider>
          <MovementsPage />
        </AppProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
    });

    resolveMovements(
      new Response(
        JSON.stringify({
          success: true,
          data: [
            {
              id: "m-1",
              inventoryItemId: "item-1",
              itemName: "Whole Milk",
              movementType: "initial_stock",
              quantityBefore: 0,
              quantityAfter: 4,
              quantityChange: 4,
              actorName: "Owner User",
              createdAt: "2026-12-01T10:00:00.000Z",
            },
            {
              id: "m-2",
              inventoryItemId: "item-1",
              itemName: "Whole Milk",
              movementType: "consumption",
              quantityBefore: 4,
              quantityAfter: 3,
              quantityChange: -1,
              actorName: "Owner User",
              createdAt: "2026-12-02T10:00:00.000Z",
            },
          ],
          meta: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
        }),
        { status: 200 }
      )
    );

    expect((await screen.findAllByText("Initial stock")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Consumed").length).toBeGreaterThan(0);
    expect(screen.queryByText("initial_stock")).not.toBeInTheDocument();
    expect(screen.queryByText("consumption")).not.toBeInTheDocument();
    expect(container.querySelectorAll(".animate-pulse").length).toBe(0);
  });

  it("shows empty state when no movements exist", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const base = baseAuthResponse(url);
      if (base) return base;
      if (url.includes("/movements")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [],
            meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    });

    render(
      <MemoryRouter>
        <AppProvider>
          <MovementsPage />
        </AppProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("No movements recorded")).toBeInTheDocument();
  });

  it("shows dismissible error alert when movements API fails", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const base = baseAuthResponse(url);
      if (base) return base;
      if (url.includes("/movements")) {
        return new Response(
          JSON.stringify({
            success: false,
            error: {
              code: "INTERNAL_SERVER_ERROR",
              message: "Failed to load history",
              details: [],
            },
          }),
          { status: 500 }
        );
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AppProvider>
          <MovementsPage />
        </AppProvider>
      </MemoryRouter>
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Failed to load history");
    await user.click(screen.getByRole("button", { name: "Dismiss message" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("InventoryFormPage — Edit Mode Loading Skeleton & Error Handling", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("shows loading skeleton in edit mode while loading item details, then populates form", async () => {
    let resolveItem!: (res: Response) => void;
    const itemPromise = new Promise<Response>((resolve) => {
      resolveItem = resolve;
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const base = baseAuthResponse(url);
      if (base) return base;
      if (url.includes("/categories")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [{ id: "cat-1", householdId: "hh-1", name: "Dairy", color: "#10b981", icon: "milk" }],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/inventory/item-42")) {
        return itemPromise;
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    });

    const { container } = render(
      <MemoryRouter initialEntries={["/inventory/item-42/edit"]}>
        <AppProvider>
          <Routes>
            <Route path="/inventory/:itemId/edit" element={<InventoryFormPage />} />
          </Routes>
        </AppProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
    });

    resolveItem(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            id: "item-42",
            householdId: "hh-1",
            name: "Greek Yogurt",
            categoryId: "cat-1",
            location: "Fridge",
            quantity: 3,
            unit: "tub",
            lowStockThreshold: 1,
            purchaseDate: "2026-12-01",
            expiryDate: "2026-12-20",
            notes: "Unsweetened",
            isArchived: false,
          },
        }),
        { status: 200 }
      )
    );

    const nameInput = await screen.findByLabelText(/Item name/i);
    expect(nameInput).toHaveValue("Greek Yogurt");
    expect(screen.getByLabelText(/Storage location/i)).toHaveValue("Fridge");
    expect(container.querySelectorAll(".animate-pulse").length).toBe(0);
  });

  it("displays API error alert when loading item details fails in edit mode", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const base = baseAuthResponse(url);
      if (base) return base;
      if (url.includes("/categories")) {
        return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
      }
      if (url.includes("/inventory/item-missing")) {
        return new Response(
          JSON.stringify({
            success: false,
            error: {
              code: "RESOURCE_NOT_FOUND",
              message: "Inventory item not found",
              details: [],
            },
          }),
          { status: 404 }
        );
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    });

    render(
      <MemoryRouter initialEntries={["/inventory/item-missing/edit"]}>
        <AppProvider>
          <Routes>
            <Route path="/inventory/:itemId/edit" element={<InventoryFormPage />} />
          </Routes>
        </AppProvider>
      </MemoryRouter>
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Inventory item not found");
  });
});
