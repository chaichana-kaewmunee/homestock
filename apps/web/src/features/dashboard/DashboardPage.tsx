import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Package,
  Plus,
  ShoppingCart,
  TrendingDown,
} from "lucide-react";
import type { DashboardSummaryDTO, MovementType } from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Skeleton,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

const MOVEMENT_LABELS: Record<MovementType, string> = {
  initial_stock: "Initial stock",
  increase: "Added",
  decrease: "Removed",
  adjustment: "Adjusted",
  consumption: "Consumed",
  correction: "Corrected",
};

export function DashboardPage() {
  const { activeHousehold, lastWsEvent } = useApp();
  const [summary, setSummary] = useState<DashboardSummaryDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<DashboardSummaryDTO>(
        `/api/households/${activeHousehold.id}/dashboard`
      );
      setSummary(res.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to load dashboard."
      );
    } finally {
      setLoading(false);
    }
  }, [activeHousehold]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (lastWsEvent && lastWsEvent.householdId === activeHousehold?.id) {
      void load();
    }
  }, [lastWsEvent, activeHousehold?.id, load]);

  if (!activeHousehold) {
    return (
      <EmptyState
        title="No household selected"
        description="Create or join a household to start tracking pantry items and expiration dates."
        action={
          <Link to="/households">
            <Button>Manage households</Button>
          </Link>
        }
      />
    );
  }

  const urgentCount =
    (summary?.expiredItems ?? 0) +
    (summary?.expiringSoon ?? 0) +
    (summary?.lowStock ?? 0);

  const metrics = [
    {
      label: "Total items",
      value: summary?.totalInventory ?? 0,
      icon: Package,
      accent: "text-brand-700 bg-brand-50",
      to: "/inventory",
    },
    {
      label: "Expiring soon",
      value: summary?.expiringSoon ?? 0,
      icon: Clock,
      accent: "text-[#b54708] bg-[#fffaeb]",
      to: "/inventory?expiryStatus=expiring_soon",
    },
    {
      label: "Expired",
      value: summary?.expiredItems ?? 0,
      icon: AlertTriangle,
      accent: "text-[#b42318] bg-[#fef3f2]",
      to: "/inventory?expiryStatus=expired",
    },
    {
      label: "Low stock",
      value: summary?.lowStock ?? 0,
      icon: TrendingDown,
      accent: "text-orange-700 bg-orange-50",
      to: "/inventory?lowStockOnly=true",
    },
    {
      label: "Shopping pending",
      value: summary?.shoppingListPending ?? 0,
      icon: ShoppingCart,
      accent: "text-sky-800 bg-sky-50",
      to: "/shopping-list",
    },
  ];

  const canManageHousehold =
    activeHousehold.role === "owner" || activeHousehold.role === "admin";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        subtitle={
          summary
            ? `${activeHousehold.name} — ${summary.todayLocal} (${summary.timezone})`
            : activeHousehold.name
        }
        actions={
          <>
            <Link to="/inventory/new">
              <Button>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add item
              </Button>
            </Link>
            <Link to="/shopping-list">
              <Button variant="secondary">Shopping list</Button>
            </Link>
            {canManageHousehold && (
              <Link to="/members">
                <Button variant="secondary">Manage members</Button>
              </Link>
            )}
          </>
        }
      />

      {error && <Alert message={error} onDismiss={() => setError(null)} />}

      {/* Stock value & waste summary (only displayed when items have unit prices) */}
      {!loading &&
        summary &&
        ((summary.totalStockValue ?? 0) > 0 ||
          (summary.expiredStockValue ?? 0) > 0) && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Card className="p-4 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-stone-500">
                  Total active stock value
                </p>
                <p className="mt-1 text-xl font-semibold text-stone-900 tabular-nums">
                  {Number(summary.totalStockValue ?? 0).toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </p>
              </div>
              <Package className="h-5 w-5 text-brand-700" aria-hidden="true" />
            </Card>
            <Card className="p-4 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-stone-500">
                  Expired waste value
                </p>
                <p className="mt-1 text-xl font-semibold text-danger-fg tabular-nums">
                  {Number(summary.expiredStockValue ?? 0).toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </p>
              </div>
              <AlertTriangle className="h-5 w-5 text-danger-fg" aria-hidden="true" />
            </Card>
          </div>
        )}

      {/* Priority action strip */}
      {!loading && summary && urgentCount > 0 && (
        <div className="rounded-xl border border-[#fedf89] bg-[#fffaeb] px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[#b54708]"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold text-stone-900">
                Needs attention in your pantry
              </h2>
              <p className="mt-0.5 text-sm text-stone-700 tabular-nums">
                {summary.expiredItems > 0 && `${summary.expiredItems} expired`}
                {summary.expiredItems > 0 &&
                  (summary.expiringSoon > 0 || summary.lowStock > 0) &&
                  ", "}
                {summary.expiringSoon > 0 &&
                  `${summary.expiringSoon} expiring soon`}
                {summary.expiringSoon > 0 && summary.lowStock > 0 && ", "}
                {summary.lowStock > 0 && `${summary.lowStock} running low`}.
              </p>
            </div>
          </div>
          <Link
            to={
              summary.expiredItems > 0
                ? "/inventory?expiryStatus=expired"
                : summary.expiringSoon > 0
                  ? "/inventory?expiryStatus=expiring_soon"
                  : "/inventory?lowStockOnly=true"
            }
          >
            <Button variant="secondary" size="sm">
              Review items
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </Link>
        </div>
      )}

      {/* Compact single-surface overview metrics */}
      <Card className="divide-y divide-stone-200 sm:divide-y-0 sm:grid sm:grid-cols-2 lg:grid-cols-5 lg:divide-x">
        {metrics.map(({ label, value, icon: Icon, accent, to }) => (
          <Link
            key={label}
            to={to}
            className="flex flex-col justify-between p-5 transition-colors hover:bg-stone-50"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-stone-600">{label}</span>
              <span className={`rounded-lg p-1.5 ${accent}`}>
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-3 text-3xl font-semibold tracking-tight text-stone-900 tabular-nums">
              {loading ? <Skeleton className="h-9 w-14" /> : value}
            </div>
          </Link>
        ))}
      </Card>

      <Card className="p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-stone-900">
            Recent activity
          </h2>
          <Link
            to="/movements"
            className="text-sm font-medium text-brand-700 hover:underline"
          >
            View full history
          </Link>
        </div>

        {loading ? (
          <div className="space-y-3 py-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-3/4" />
          </div>
        ) : !summary || summary.recentActivity.length === 0 ? (
          <p className="py-8 text-center text-sm text-stone-600">
            No inventory movements yet. Add your first item to start tracking stock changes.
          </p>
        ) : (
          <div className="divide-y divide-stone-100">
            {summary.recentActivity.map((m) => (
              <div
                key={m.id}
                className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <Link
                    to={`/inventory/${m.inventoryItemId}`}
                    className="font-medium text-stone-900 hover:text-brand-700 hover:underline"
                  >
                    {m.itemName}
                  </Link>
                  <span className="ml-2 inline-block rounded bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700">
                    {MOVEMENT_LABELS[m.movementType]}
                  </span>
                  {m.reason && (
                    <p className="mt-0.5 text-xs text-stone-500">{m.reason}</p>
                  )}
                </div>
                <div className="flex items-center gap-4 text-sm tabular-nums">
                  <span
                    className={`font-semibold ${
                      m.quantityChange >= 0 ? "text-success-fg" : "text-danger-fg"
                    }`}
                  >
                    {m.quantityChange >= 0 ? "+" : ""}
                    {m.quantityChange}
                  </span>
                  <span className="text-xs text-stone-500">
                    {new Date(m.createdAt).toLocaleString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
