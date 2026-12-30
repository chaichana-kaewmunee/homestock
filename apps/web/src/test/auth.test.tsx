import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  EmailVerificationBanner,
  ForgotPasswordPage,
  LoginPage,
  ProfilePage,
  RegisterPage,
  ResetPasswordPage,
} from "../features/auth/AuthPages";
import { AppProvider, useApp } from "../lib/context";

function RefreshTrigger() {
  const { households, refreshHouseholds } = useApp();
  return (
    <div>
      <span data-testid="count">{households.length}</span>
      <button type="button" onClick={() => void refreshHouseholds()}>
        Refresh
      </button>
    </div>
  );
}

describe("Authentication Pages — Behavior", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("shows error alert when login fails with invalid credentials", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: "AUTHENTICATION_REQUIRED", message: "Auth required", details: [] },
          }),
          { status: 401 }
        );
      }
      if (url.includes("/api/v1/auth/login")) {
        return new Response(
          JSON.stringify({
            success: false,
            error: {
              code: "INVALID_CREDENTIALS",
              message: "Invalid email or password",
              details: [],
            },
          }),
          { status: 401 }
        );
      }
      return new Response("{}", { status: 404 });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AppProvider>
          <LoginPage />
        </AppProvider>
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText("Email"), "wrong@example.com");
    await user.type(screen.getByLabelText("Password"), "WrongPass1");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Invalid email or password"
      );
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it("renders RegisterPage form fields and password guidance", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: { code: "AUTHENTICATION_REQUIRED", message: "Unauth", details: [] },
        }),
        { status: 401 }
      )
    );

    render(
      <MemoryRouter>
        <AppProvider>
          <RegisterPage />
        </AppProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/auth/me"),
        expect.anything()
      );
    });

    expect(screen.getByLabelText("Full name")).toBeRequired();
    expect(screen.getByLabelText("Email")).toBeRequired();
    expect(screen.getByLabelText("Password")).toBeRequired();
    expect(
      screen.getByText(/Minimum 8 characters/i)
    ).toBeInTheDocument();
  });

  it("ProfilePage: confirms logout-all via dialog, supports cancel, and does not call /logout afterwards", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: "user-1",
                name: "Test User",
                email: "test@example.com",
                isActive: true,
                createdAt: new Date().toISOString(),
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/households")) {
        return new Response(JSON.stringify({ success: true, data: [] }), {
          status: 200,
        });
      }
      if (url.includes("/api/v1/auth/logout-all") && init?.method === "POST") {
        return new Response(JSON.stringify({ success: true, data: { revoked: 2 } }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/profile"]}>
        <AppProvider>
          <Routes>
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/login" element={<div>Login destination</div>} />
          </Routes>
        </AppProvider>
      </MemoryRouter>
    );

    const triggerBtn = await screen.findByRole("button", {
      name: "Logout all devices",
    });

    // Open confirmation dialog and cancel — should NOT call logout-all
    await user.click(triggerBtn);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Sign out of all devices?");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/auth/logout-all"),
      expect.anything()
    );

    // Open again and confirm — calls logout-all once and navigates to /login without calling /api/v1/auth/logout
    await user.click(triggerBtn);
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Logout all devices",
      })
    );

    await waitFor(() => {
      expect(screen.getByText("Login destination")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/auth/logout-all"),
      expect.objectContaining({ method: "POST" })
    );
    const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(calledUrls.some((u) => u.endsWith("/api/v1/auth/logout"))).toBe(false);
    // SEC-AUD-01: active household storage key cleared on sign-out
    expect(localStorage.getItem("homestock_active_household_id")).toBeNull();
  });

  it("ForgotPasswordPage & ResetPasswordPage: requests reset and submits token from URL", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: "AUTHENTICATION_REQUIRED", message: "Unauth", details: [] },
          }),
          { status: 401 }
        );
      }
      if (url.includes("/api/v1/auth/forgot-password") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              requested: true,
              message: "If an account exists for that email, a reset link has been sent.",
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/v1/auth/reset-password") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ success: true, data: { reset: true } }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={["/forgot-password"]}>
        <AppProvider>
          <ForgotPasswordPage />
        </AppProvider>
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText("Email"), "user@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "If an account exists for that email"
      );
    });
    unmount();

    render(
      <MemoryRouter initialEntries={["/reset-password?token=valid-reset-token-1234"]}>
        <AppProvider>
          <ResetPasswordPage />
        </AppProvider>
      </MemoryRouter>
    );

    expect(screen.getByLabelText("Reset token")).toHaveValue(
      "valid-reset-token-1234"
    );
    await user.type(screen.getByLabelText("New password"), "NewStrongPass1!");
    await user.type(screen.getByLabelText("Confirm new password"), "DifferentPass1!");
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Passwords do not match");

    await user.clear(screen.getByLabelText("Confirm new password"));
    await user.type(screen.getByLabelText("Confirm new password"), "NewStrongPass1!");
    await user.click(screen.getByRole("button", { name: "Reset password" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Your password has been reset"
      );
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/auth/reset-password"),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          token: "valid-reset-token-1234",
          newPassword: "NewStrongPass1!",
        }),
      })
    );
  });

  it("HS-07: clears offline SW API cache and active household key on WS 4001 revocation", async () => {
    localStorage.setItem("homestock_active_household_id", "hh-revoked");
    const deleteCacheMock = vi.fn().mockResolvedValue(true);
    const originalCaches = (globalThis as { caches?: CacheStorage }).caches;
    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: { delete: deleteCacheMock },
    });

    const sockets: Array<{
      onclose: ((ev: { code: number }) => void) | null;
      onopen: (() => void) | null;
      onmessage: ((ev: { data: string }) => void) | null;
      onerror: (() => void) | null;
      send: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    }> = [];
    const OriginalWS = globalThis.WebSocket;
    class MockWebSocket {
      onclose: ((ev: { code: number }) => void) | null = null;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      send = vi.fn();
      close = vi.fn();
      constructor() {
        sockets.push(this);
      }
    }
    Object.defineProperty(globalThis, "WebSocket", {
      configurable: true,
      value: MockWebSocket,
    });

    let meCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        meCalls += 1;
        if (meCalls === 1) {
          return new Response(
            JSON.stringify({
              success: true,
              data: {
                user: {
                  id: "u1",
                  name: "Test User",
                  email: "test@example.com",
                  isActive: true,
                  createdAt: new Date().toISOString(),
                },
              },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: "AUTHENTICATION_REQUIRED", message: "Revoked", details: [] },
          }),
          { status: 401 }
        );
      }
      if (url.endsWith("/api/v1/households")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                id: "hh-revoked",
                name: "Home",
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
      return new Response("{}", { status: 404 });
    });

    try {
      render(
        <MemoryRouter>
          <AppProvider>
            <div>App Ready</div>
          </AppProvider>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(sockets.length).toBeGreaterThanOrEqual(1);
      });

      sockets[0]?.onclose?.({ code: 4001 });

      await waitFor(() => {
        expect(deleteCacheMock).toHaveBeenCalledWith("homestock-offline-api-v1");
      });
      expect(localStorage.getItem("homestock_active_household_id")).toBeNull();
    } finally {
      Object.defineProperty(globalThis, "WebSocket", {
        configurable: true,
        value: OriginalWS,
      });
      Object.defineProperty(globalThis, "caches", {
        configurable: true,
        value: originalCaches,
      });
    }
  });

  it("SA-09: EmailVerificationBanner renders for unverified user and calls POST /api/v1/auth/verify-email/request", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: "u-unver",
                name: "Unverified",
                email: "unver@example.com",
                isActive: true,
                emailVerifiedAt: null,
                createdAt: new Date().toISOString(),
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/households")) {
        return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
      }
      if (url.includes("/api/v1/auth/verify-email/request") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              requested: true,
              message: "If your email is not yet verified, a verification link has been sent.",
            },
          }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AppProvider>
          <EmailVerificationBanner />
        </AppProvider>
      </MemoryRouter>
    );

    const resendBtn = await screen.findByRole("button", {
      name: "Resend verification email",
    });
    await user.click(resendBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("verification link has been sent");
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/auth/verify-email/request"),
      expect.objectContaining({ method: "POST" })
    );

    // 429 rate-limit error state is surfaced cleanly
    fetchMock.mockImplementationOnce(async () =>
      new Response(
        JSON.stringify({
          success: false,
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many requests, please try again later",
            details: [],
          },
        }),
        { status: 429 }
      )
    );
    await user.click(resendBtn);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Too many requests");
    });
  });

  it("SA-15: clears targeted SW household cache when refreshHouseholds removes a household", async () => {
    const postMessageMock = vi.fn();
    const originalSW = navigator.serviceWorker;
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { controller: { postMessage: postMessageMock } },
    });

    let call = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: "u1",
                name: "User",
                email: "u@example.com",
                isActive: true,
                emailVerifiedAt: new Date().toISOString(),
                createdAt: new Date().toISOString(),
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/households")) {
        call += 1;
        const rows =
          call === 1
            ? [
                {
                  id: "hh-keep",
                  name: "Keep",
                  timezone: "UTC",
                  expiringSoonDays: 7,
                  role: "owner",
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
                {
                  id: "hh-removed",
                  name: "Removed",
                  timezone: "UTC",
                  expiringSoonDays: 7,
                  role: "member",
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ]
            : [
                {
                  id: "hh-keep",
                  name: "Keep",
                  timezone: "UTC",
                  expiringSoonDays: 7,
                  role: "owner",
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ];
        return new Response(JSON.stringify({ success: true, data: rows }), {
          status: 200,
        });
      }
      return new Response("{}", { status: 404 });
    });

    try {
      const user = userEvent.setup();
      render(
        <MemoryRouter>
          <AppProvider>
            <RefreshTrigger />
          </AppProvider>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByTestId("count")).toHaveTextContent("2");
      });

      await user.click(screen.getByRole("button", { name: "Refresh" }));

      await waitFor(() => {
        expect(screen.getByTestId("count")).toHaveTextContent("1");
      });
      expect(postMessageMock).toHaveBeenCalledWith({
        type: "CLEAR_HOUSEHOLD_API_CACHE",
        householdId: "hh-removed",
      });
    } finally {
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: originalSW,
      });
    }
  });
});
