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
import type {
  DashboardSummaryDTO,
  MovementType,
  RestockResultDTO,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Skeleton,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { formatDateTime } from "../../lib/date";
import { useApp } from "../../lib/context";
import { useI18n } from "../../lib/i18n";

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
  const { t } = useI18n();
  const [summary, setSummary] = useState<DashboardSummaryDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [restocking, setRestocking] = useState(false);
  const [loading, setLoading] = useState(true);

  const handleSmartRestock = async () => {
    if (!activeHousehold) return;
    setError(null);
    setFeedback(null);
    setRestocking(true);
    try {
      const res = await apiRequest<RestockResultDTO>(
        `/api/households/${activeHousehold.id}/inventory/restock-to-shopping-list`,
        { method: "POST" }
      );
      setFeedback(
        res.data.addedCount > 0
          ? `Added ${res.data.addedCount} item(s) to shopping list${res.data.skippedCount > 0 ? ` (${res.data.skippedCount} already pending)` : ""}.`
          : "All low-stock or expired items are already on your shopping list."
      );
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to add restock items."
      );
    } finally {
      setRestocking(false);
    }
  };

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
      label: t("dashboard.totalItems"),
      value: summary?.totalInventory ?? 0,
      icon: Package,
      accent: "text-brand-700 bg-brand-50",
      to: "/inventory",
    },
    {
      label: t("dashboard.expiringSoon"),
      value: summary?.expiringSoon ?? 0,
      icon: Clock,
      accent: "text-warning-fg bg-warning-bg",
      to: "/inventory?expiryStatus=expiring_soon",
    },
    {
      label: t("dashboard.expired"),
      value: summary?.expiredItems ?? 0,
      icon: AlertTriangle,
      accent: "text-danger-fg bg-danger-bg",
      to: "/inventory?expiryStatus=expired",
    },
    {
      label: t("dashboard.lowStock"),
      value: summary?.lowStock ?? 0,
      icon: TrendingDown,
      accent: "text-orange-700 bg-orange-50",
      to: "/inventory?lowStockOnly=true",
    },
    {
      label: t("dashboard.shoppingPending"),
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
        title={t("dashboard.title")}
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
                {t("dashboard.addItem")}
              </Button>
            </Link>
            <Link to="/shopping-list">
              <Button variant="secondary">{t("dashboard.shoppingList")}</Button>
            </Link>
            {canManageHousehold && (
              <Link to="/members">
                <Button variant="secondary">{t("dashboard.manageMembers")}</Button>
              </Link>
            )}
          </>
        }
      />

      {error && <Alert message={error} onDismiss={() => setError(null)} />}
      {feedback && (
        <Alert
          variant="success"
          message={feedback}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {/* Stock value & waste summary (only displayed when items have unit prices) */}
      {!loading &&
        summary &&
        ((summary.totalStockValue ?? 0) > 0 ||
          (summary.expiredStockValue ?? 0) > 0) && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Card className="p-4 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-stone-500">
                  {t("dashboard.totalStockValue")}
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
                  {t("dashboard.expiredWasteValue")}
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

      {/* 6-month value & waste trend chart */}
      {!loading &&
        summary?.monthlyTrends &&
        summary.monthlyTrends.some(
          (m) => m.addedValue > 0 || m.wasteValue > 0
        ) && (() => {
          const maxVal = Math.max(
            1,
            ...summary.monthlyTrends.flatMap((m) => [m.addedValue, m.wasteValue])
          );
          return (
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-stone-900">
                  {t("dashboard.trendsTitle")}
                </h2>
                <div className="flex items-center gap-4 text-xs text-stone-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-brand-600" aria-hidden="true" />
                    {t("dashboard.addedValue")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-danger-fg" aria-hidden="true" />
                    {t("dashboard.wasteValue")}
                  </span>
                </div>
              </div>
              <div
                className="grid grid-cols-6 gap-2 sm:gap-4 items-end h-36 pt-2"
                role="img"
                aria-label="Monthly added stock value and expired waste trend bar chart"
              >
                {summary.monthlyTrends.map((m) => (
                  <div key={m.month} className="flex flex-col items-center gap-1.5 h-full justify-end">
                    <div className="flex items-end gap-1 w-full justify-center flex-1">
                      <div
                        className="w-3 sm:w-5 rounded-t bg-brand-600 transition-all"
                        style={{
                          height: `${Math.max(m.addedValue > 0 ? 4 : 0, Math.round((m.addedValue / maxVal) * 100))}%`,
                        }}
                        title={`${m.month} added: ${m.addedValue.toFixed(2)}`}
                      />
                      <div
                        className="w-3 sm:w-5 rounded-t bg-danger-fg transition-all"
                        style={{
                          height: `${Math.max(m.wasteValue > 0 ? 4 : 0, Math.round((m.wasteValue / maxVal) * 100))}%`,
                        }}
                        title={`${m.month} waste: ${m.wasteValue.toFixed(2)}`}
                      />
                    </div>
                    <span className="text-[11px] text-stone-500 tabular-nums">
                      {m.month.slice(5)}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          );
        })()}

      {/* Priority action strip */}
      {!loading && summary && urgentCount > 0 && (
        <div className="rounded-xl border border-warning-border bg-warning-bg px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-warning-fg"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold text-stone-900">
                {t("dashboard.needsAttention")}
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
          <div className="flex flex-wrap gap-2">
            {(summary.expiredItems > 0 || summary.lowStock > 0) && (
              <Button
                variant="secondary"
                size="sm"
                disabled={restocking}
                onClick={() => void handleSmartRestock()}
              >
                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                {restocking ? "Adding..." : t("dashboard.restock")}
              </Button>
            )}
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
                {t("dashboard.reviewItems")}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </Link>
          </div>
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
            {t("dashboard.recentActivity")}
          </h2>
          <Link
            to="/movements"
            className="text-sm font-medium text-brand-700 hover:underline"
          >
            {t("dashboard.viewHistory")}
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
                    {formatDateTime(m.createdAt)}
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
