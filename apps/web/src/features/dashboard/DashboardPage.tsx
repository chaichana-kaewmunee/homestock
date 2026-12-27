import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Clock,
  Package,
  Plus,
  ShoppingCart,
  TrendingDown,
} from "lucide-react";
import type { DashboardSummaryDTO } from "@homestock/shared";
import { Alert, Button, Card, EmptyState, PageHeader } from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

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
        err instanceof ApiClientError ? err.message : "Failed to load dashboard"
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
        description="Create or join a household to start tracking your inventory."
        action={
          <Link to="/households">
            <Button>Manage households</Button>
          </Link>
        }
      />
    );
  }

  const statCards = [
    {
      label: "Total Inventory",
      value: summary?.totalInventory ?? 0,
      icon: Package,
      color: "text-emerald-700 bg-emerald-50",
      to: "/inventory",
    },
    {
      label: "Expiring Soon",
      value: summary?.expiringSoon ?? 0,
      icon: Clock,
      color: "text-amber-700 bg-amber-50",
      to: "/inventory?expiryStatus=expiring_soon",
    },
    {
      label: "Expired Items",
      value: summary?.expiredItems ?? 0,
      icon: AlertTriangle,
      color: "text-rose-700 bg-rose-50",
      to: "/inventory?expiryStatus=expired",
    },
    {
      label: "Low Stock",
      value: summary?.lowStock ?? 0,
      icon: TrendingDown,
      color: "text-orange-700 bg-orange-50",
      to: "/inventory?lowStockOnly=true",
    },
    {
      label: "Shopping Pending",
      value: summary?.shoppingListPending ?? 0,
      icon: ShoppingCart,
      color: "text-sky-700 bg-sky-50",
      to: "/shopping-list",
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        subtitle={
          summary
            ? `${activeHousehold.name} · ${summary.todayLocal} (${summary.timezone})`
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
          </>
        }
      />

      {error && <Alert message={error} />}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {statCards.map(({ label, value, icon: Icon, color, to }) => (
          <Link key={label} to={to} className="block group">
            <Card className="p-4 transition-shadow group-hover:shadow-md">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-stone-500">{label}</span>
                <span className={`rounded-lg p-2 ${color}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-3 text-3xl font-semibold text-stone-900">
                {loading ? "–" : value}
              </div>
            </Card>
          </Link>
        ))}
      </div>

      <Card className="p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-stone-900">Recent Activity</h2>
          <Link
            to="/movements"
            className="text-sm font-medium text-emerald-700 hover:underline"
          >
            View all
          </Link>
        </div>

        {!summary || summary.recentActivity.length === 0 ? (
          <p className="text-sm text-stone-500 py-6 text-center">
            No inventory movements yet. Add your first item to get started.
          </p>
        ) : (
          <div className="divide-y divide-stone-100">
            {summary.recentActivity.map((m) => (
              <div
                key={m.id}
                className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <span className="font-medium text-stone-900">{m.itemName}</span>
                  <span className="ml-2 text-xs rounded bg-stone-100 px-2 py-0.5 text-stone-600">
                    {m.movementType}
                  </span>
                  {m.reason && (
                    <p className="text-xs text-stone-500 mt-0.5">{m.reason}</p>
                  )}
                </div>
                <div className="flex items-center gap-4 text-sm">
                  <span
                    className={`font-semibold ${
                      m.quantityChange >= 0 ? "text-emerald-700" : "text-rose-700"
                    }`}
                  >
                    {m.quantityChange >= 0 ? "+" : ""}
                    {m.quantityChange}
                  </span>
                  <span className="text-xs text-stone-400">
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
