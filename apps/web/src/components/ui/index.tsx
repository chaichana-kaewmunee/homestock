import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  MinusCircle,
  X,
} from "lucide-react";
import type { ExpiryStatus } from "@homestock/shared";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "sm" | "md" | "lg";
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: ButtonProps) {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";
  const variants = {
    primary:
      "bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800 shadow-xs",
    secondary:
      "bg-surface text-stone-800 border border-stone-300 hover:bg-stone-50 hover:border-stone-400",
    danger: "bg-[#b42318] text-white hover:bg-[#912018]",
    ghost: "text-stone-600 hover:bg-stone-100 hover:text-stone-900",
  };
  const sizes = {
    sm: "min-h-[36px] px-3 py-1.5 text-sm",
    md: "min-h-[40px] px-4 py-2 text-sm",
    lg: "min-h-[44px] px-5 py-2.5 text-base",
  };

  return (
    <button
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    />
  );
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export function Input({
  label,
  hint,
  error,
  id,
  className = "",
  ...props
}: InputProps) {
  const fallbackId = useId();
  const inputId = id ?? props.name ?? fallbackId;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;

  return (
    <div className="space-y-1">
      {label && (
        <div className="flex items-center gap-0.5">
          <label
            htmlFor={inputId}
            className="block text-sm font-medium text-stone-800"
          >
            {label}
          </label>
          {props.required && (
            <span className="text-sm text-[#b42318]" aria-hidden="true">
              *
            </span>
          )}
        </div>
      )}
      <input
        id={inputId}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : hint ? hintId : undefined}
        className={`w-full min-h-[40px] rounded-lg border px-3 py-2 text-sm bg-surface transition-colors placeholder:text-stone-400 ${
          error
            ? "border-[#f04438] focus:border-[#b42318]"
            : "border-stone-300 focus:border-brand-600"
        } ${className}`}
        {...props}
      />
      {hint && !error && (
        <p id={hintId} className="text-xs text-stone-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-xs text-[#b42318]">
          {error}
        </p>
      )}
    </div>
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
}

export function Select({
  label,
  id,
  className = "",
  children,
  ...props
}: SelectProps) {
  const fallbackId = useId();
  const selectId = id ?? props.name ?? fallbackId;
  return (
    <div className="space-y-1">
      {label && (
        <label
          htmlFor={selectId}
          className="block text-sm font-medium text-stone-800"
        >
          {label}
        </label>
      )}
      <select
        id={selectId}
        className={`w-full min-h-[40px] rounded-lg border border-stone-300 bg-surface px-3 py-2 text-sm text-stone-900 focus:border-brand-600 ${className}`}
        {...props}
      >
        {children}
      </select>
    </div>
  );
}

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border border-stone-200/90 bg-surface ${className}`}
    >
      {children}
    </div>
  );
}

export function ExpiryBadge({
  status,
  daysUntilExpiry,
}: {
  status: ExpiryStatus;
  daysUntilExpiry: number | null;
}) {
  if (status === "expired") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#fef3f2] px-2.5 py-0.5 text-xs font-medium text-[#b42318] border border-[#fecdca] whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Expired{daysUntilExpiry !== null ? ` (${Math.abs(daysUntilExpiry)}d)` : ""}
      </span>
    );
  }
  if (status === "expiring_soon") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#fffaeb] px-2.5 py-0.5 text-xs font-medium text-[#b54708] border border-[#fedf89] whitespace-nowrap">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {daysUntilExpiry === 0 ? "Expires today" : `Expiring (${daysUntilExpiry}d)`}
      </span>
    );
  }
  if (status === "normal") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfdf3] px-2.5 py-0.5 text-xs font-medium text-[#067647] border border-[#abefc6] whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Fresh{daysUntilExpiry !== null ? ` (${daysUntilExpiry}d)` : ""}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-600 border border-stone-200 whitespace-nowrap">
      <MinusCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      No expiry
    </span>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-sm text-stone-600">{subtitle}</p>}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-stone-300 bg-surface px-6 py-12 text-center">
      <h3 className="text-base font-medium text-stone-900">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-stone-600">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Alert({
  variant = "error",
  message,
  onDismiss,
}: {
  variant?: "error" | "success" | "info";
  message: string;
  onDismiss?: () => void;
}) {
  const styles = {
    error: "bg-[#fef3f2] text-[#b42318] border-[#fecdca]",
    success: "bg-[#ecfdf3] text-[#067647] border-[#abefc6]",
    info: "bg-sky-50 text-sky-900 border-sky-200",
  };
  const Icon =
    variant === "success"
      ? CheckCircle2
      : variant === "info"
        ? Info
        : AlertCircle;

  return (
    <div
      role="alert"
      className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${styles[variant]}`}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="rounded p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-stone-200/80 ${className}`}
    />
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    document.body.style.overflow = "hidden";

    const focusableSelector =
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

    // Move focus into the dialog on open (CW-16)
    const initialFocusables =
      dialogRef.current?.querySelectorAll<HTMLElement>(focusableSelector);
    initialFocusables?.[0]?.focus();

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(focusableSelector)
        ).filter((el) => el.getAttribute("type") !== "hidden");
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;
        if (
          e.shiftKey &&
          (active === first || !dialogRef.current.contains(active))
        ) {
          e.preventDefault();
          last.focus();
        } else if (
          !e.shiftKey &&
          (active === last || !dialogRef.current.contains(active))
        ) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKey);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKey);
      previouslyFocused?.focus();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-xl bg-surface p-6 shadow-xl border border-stone-200"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold text-stone-900">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  variant = "danger",
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  variant?: "danger" | "primary";
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onCancel}>
      <p className="text-sm text-stone-600 leading-relaxed">{description}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={loading}>
          Cancel
        </Button>
        <Button variant={variant} onClick={onConfirm} disabled={loading}>
          {loading ? "Processing..." : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
