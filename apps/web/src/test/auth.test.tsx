import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { LoginPage, RegisterPage } from "../features/auth/AuthPages";
import { AppProvider } from "../lib/context";

describe("Authentication Pages — Behavior", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("shows error alert when login fails with invalid credentials", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/auth/me")) {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: "AUTHENTICATION_REQUIRED", message: "Auth required", details: [] },
          }),
          { status: 401 }
        );
      }
      if (url.includes("/api/auth/login")) {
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

  it("renders RegisterPage form fields and password guidance", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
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

    expect(screen.getByLabelText("Full name")).toBeRequired();
    expect(screen.getByLabelText("Email")).toBeRequired();
    expect(screen.getByLabelText("Password")).toBeRequired();
    expect(
      screen.getByText(/Minimum 8 characters/i)
    ).toBeInTheDocument();
  });
});
