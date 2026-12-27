import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  Alert,
  Button,
  EmptyState,
  ExpiryBadge,
  Input,
  Modal,
} from "../components/ui/index";

describe("UI Components — Accessibility & Behavior", () => {
  it("renders Button and handles user clicks when enabled", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save item</Button>);
    await user.click(screen.getByRole("button", { name: "Save item" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("prevents click on disabled Button", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Submit
      </Button>
    );
    const btn = screen.getByRole("button", { name: "Submit" });
    expect(btn).toBeDisabled();
    await user.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("links Input label and announces validation error via alert role", () => {
    render(<Input label="Email" name="email" error="Invalid email address" />);
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid email address");
  });

  it("renders ExpiryBadge with readable text (not color alone)", () => {
    const { rerender } = render(
      <ExpiryBadge status="expired" daysUntilExpiry={-2} />
    );
    expect(screen.getByText(/Expired \(2d\)/)).toBeInTheDocument();

    rerender(<ExpiryBadge status="expiring_soon" daysUntilExpiry={0} />);
    expect(screen.getByText("Expires today")).toBeInTheDocument();

    rerender(<ExpiryBadge status="normal" daysUntilExpiry={10} />);
    expect(screen.getByText(/Fresh \(10d\)/)).toBeInTheDocument();

    rerender(<ExpiryBadge status="no_expiry" daysUntilExpiry={null} />);
    expect(screen.getByText("No expiry")).toBeInTheDocument();
  });

  it("renders EmptyState and Alert messages", () => {
    render(
      <>
        <EmptyState title="No items" description="Add your first item." />
        <Alert variant="error" message="Something went wrong" />
      </>
    );
    expect(screen.getByText("No items")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
  });

  it("opens and closes Modal via close button", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Modal open={true} title="Adjust Quantity" onClose={onClose}>
        <p>Modal body content</p>
      </Modal>
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Modal body content")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close modal" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
