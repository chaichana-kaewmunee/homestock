import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppLayout } from "../components/layout/AppLayout";
import { MembersPage } from "../features/households/HouseholdManagementPages";
import { HouseholdOnboardingPage } from "../features/households/HouseholdOnboardingPage";
import { InventoryFormPage } from "../features/inventory/InventoryFormPage";
import { MovementsPage } from "../features/inventory-movements/MovementsPage";
import { AppProvider, useApp } from "../lib/context";

function baseAuthResponse(url: string): Response | null {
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

function WsStatusConsumer() {
  const { user, activeHousehold } = useApp();
  if (!user) return <div>SignedOut</div>;
  return <div>Role:{activeHousehold?.role ?? "none"}</div>;
}

describe("DEF-07 & DEF-08 — WebSocket Revocation/Role Sync & Member Self-Leave", () => {
  const OriginalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    globalThis.WebSocket = OriginalWebSocket;
  });

  it("AppProvider refreshes household role on household.member.updated and re-verifies session on WS close 4001", async () => {
    interface FakeSocket {
      onopen: (() => void) | null;
      onmessage: ((e: { data: string }) => void) | null;
      onclose: ((e: { code: number }) => void) | null;
      onerror: (() => void) | null;
      send: (data: string) => void;
      close: () => void;
    }
    const sockets: FakeSocket[] = [];
    class MockWebSocket implements FakeSocket {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onclose: ((e: { code: number }) => void) | null = null;
      onerror: (() => void) | null = null;
      send = vi.fn();
      close = vi.fn();
      constructor(_url: string) {
        sockets.push(this);
      }
    }
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    let currentRole: "admin" | "member" = "admin";
    let sessionRevoked = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        if (sessionRevoked) {
          return new Response(
            JSON.stringify({
              success: false,
              error: { code: "AUTHENTICATION_REQUIRED", message: "Revoked", details: [] },
            }),
            { status: 401 }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: "user-1",
                name: "Sync User",
                email: "sync@example.com",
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
                role: currentRole,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    });

    render(
      <MemoryRouter>
        <AppProvider>
          <WsStatusConsumer />
        </AppProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("Role:admin")).toBeInTheDocument();
    await waitFor(() => {
      expect(sockets.length).toBeGreaterThan(0);
    });
    const activeSocket = sockets[sockets.length - 1]!;

    // Simulate role demotion event over WebSocket
    currentRole = "member";
    await act(async () => {
      activeSocket.onopen?.();
      activeSocket.onmessage?.({
        data: JSON.stringify({
          event: "household.member.updated",
          eventId: "ev-1",
          householdId: "hh-1",
          occurredAt: new Date().toISOString(),
          payload: { userId: "user-1", role: "member" },
        }),
      });
    });

    expect(await screen.findByText("Role:member")).toBeInTheDocument();

    // Simulate server revoking session and closing WS with code 4001
    sessionRevoked = true;
    await act(async () => {
      activeSocket.onclose?.({ code: 4001 });
    });

    expect(await screen.findByText("SignedOut")).toBeInTheDocument();
  });

  it("DR-03: caps repeated WS 4001 silent /api/v1/auth/me re-checks instead of looping indefinitely", async () => {
    interface FakeSocket {
      onopen: (() => void) | null;
      onmessage: ((e: { data: string }) => void) | null;
      onclose: ((e: { code: number }) => void) | null;
      onerror: (() => void) | null;
      send: (data: string) => void;
      close: () => void;
    }
    const sockets: FakeSocket[] = [];
    class MockWebSocket implements FakeSocket {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onclose: ((e: { code: number }) => void) | null = null;
      onerror: (() => void) | null = null;
      send = vi.fn();
      close = vi.fn();
      constructor(_url: string) {
        sockets.push(this);
      }
    }
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    let meCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        meCalls += 1;
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: "user-1",
                name: "Loop Guard User",
                email: "loop@example.com",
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
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    });

    render(
      <MemoryRouter>
        <AppProvider>
          <WsStatusConsumer />
        </AppProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("Role:owner")).toBeInTheDocument();
    expect(meCalls).toBe(1);

    // Fire 4 consecutive 4001 closes while /api/v1/auth/me stays 200 — capped at 2 re-checks (total 3)
    for (let i = 0; i < 4; i += 1) {
      const latest = sockets[sockets.length - 1]!;
      await act(async () => {
        latest.onclose?.({ code: 4001 });
      });
    }

    await waitFor(() => {
      expect(meCalls).toBe(3);
    });
  });

  it("MembersPage allows a regular member to leave the household via confirmation dialog", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: "member-1",
                name: "Regular Member",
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
                id: "hh-1",
                name: "Shared Home",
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
      if (url.endsWith("/api/v1/households/hh-1/members") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              { userId: "owner-1", name: "Owner", email: "owner@example.com", role: "owner", joinedAt: new Date().toISOString() },
              { userId: "member-1", name: "Regular Member", email: "member@example.com", role: "member", joinedAt: new Date().toISOString() },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/households/hh-1/members/member-1") && init?.method === "DELETE") {
        return new Response(JSON.stringify({ success: true, data: { removed: true } }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/members"]}>
        <AppProvider>
          <Routes>
            <Route path="/members" element={<MembersPage />} />
            <Route path="/households" element={<div>Households Directory</div>} />
          </Routes>
        </AppProvider>
      </MemoryRouter>
    );

    const leaveBtn = await screen.findByRole("button", { name: "Leave household" });
    await user.click(leaveBtn);
    expect(screen.getByRole("dialog")).toHaveTextContent('Leave "Shared Home"?');

    await user.click(
      screen.getAllByRole("button", { name: "Leave household" })[1]!
    );

    expect(await screen.findByText("Households Directory")).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/households/hh-1/members/member-1"),
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("RBAC UI: hides Categories & Settings links for member and shows them for owner/admin", async () => {
    const mockForRole = (role: "owner" | "admin" | "member") =>
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/api/v1/auth/me")) {
          return new Response(
            JSON.stringify({
              success: true,
              data: {
                user: {
                  id: "u-1",
                  name: "Role User",
                  email: "role@example.com",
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
                  name: "Role Home",
                  timezone: "Asia/Bangkok",
                  expiringSoonDays: 7,
                  role,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes("/dashboard")) {
          return new Response(
            JSON.stringify({
              success: true,
              data: { unreadNotifications: 0 },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ success: true, data: [] }), {
          status: 200,
        });
      });

    mockForRole("member");
    const { unmount } = render(
      <MemoryRouter>
        <AppProvider>
          <AppLayout>
            <div>Content</div>
          </AppLayout>
        </AppProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("Member")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Categories" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Inventory" })).toBeInTheDocument();
    unmount();

    vi.restoreAllMocks();
    mockForRole("owner");
    render(
      <MemoryRouter>
        <AppProvider>
          <AppLayout>
            <div>Content</div>
          </AppLayout>
        </AppProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("Owner")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Categories" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
  });

  it("HouseholdOnboardingPage pre-fills invite token from ?token= query param", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: "u-1",
                name: "Invitee",
                email: "invitee@example.com",
                isActive: true,
                createdAt: new Date().toISOString(),
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
      });
    });

    render(
      <MemoryRouter initialEntries={["/households/accept-invite?token=invite-xyz-789"]}>
        <AppProvider>
          <HouseholdOnboardingPage />
        </AppProvider>
      </MemoryRouter>
    );

    const tokenInput = await screen.findByLabelText("Invitation token");
    expect(tokenInput).toHaveValue("invite-xyz-789");
  });
});
