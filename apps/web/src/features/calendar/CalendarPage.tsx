import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  getLocalDateString,
  type InventoryItemDTO,
  type PaginationMeta,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  ExpiryBadge,
  PageHeader,
  Skeleton,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { formatDate } from "../../lib/date";
import { useApp } from "../../lib/context";

function getHouseholdMonthStart(timezone?: string): Date {
  const localDate = getLocalDateString(timezone ?? "Asia/Bangkok");
  const year = Number(localDate.slice(0, 4));
  const month = Number(localDate.slice(5, 7)) - 1;
  return new Date(year, month, 1);
}

export function CalendarPage() {
  const { activeHousehold, lastWsEvent } = useApp();
  const [items, setItems] = useState<InventoryItemDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [isTruncated, setIsTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState(() =>
    getHouseholdMonthStart(activeHousehold?.timezone)
  );
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  useEffect(() => {
    if (!activeHousehold) return;
    setCursor(getHouseholdMonthStart(activeHousehold.timezone));
    setSelectedDate(null);
  }, [activeHousehold]);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setLoading(true);
    setError(null);
    try {
      const y = cursor.getFullYear();
      const m = cursor.getMonth();
      const lastDay = new Date(y, m + 1, 0).getDate();
      const expiryFrom = `${y}-${String(m + 1).padStart(2, "0")}-01`;
      const expiryTo = `${y}-${String(m + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

      const collected: InventoryItemDTO[] = [];
      let currentPage = 1;
      let totalPages = 1;

      do {
        const res = await apiRequest<InventoryItemDTO[], PaginationMeta>(
          `/api/households/${activeHousehold.id}/inventory?expiryFrom=${expiryFrom}&expiryTo=${expiryTo}&page=${currentPage}&pageSize=100`
        );
        collected.push(...res.data);
        totalPages = res.meta?.totalPages ?? 1;
        currentPage += 1;
      } while (currentPage <= totalPages && currentPage <= 20);

      setIsTruncated(totalPages > 20);
      setItems(collected);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load expiration calendar."
      );
    } finally {
      setLoading(false);
    }
  }, [activeHousehold, cursor]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (
      lastWsEvent &&
      lastWsEvent.householdId === activeHousehold?.id &&
      lastWsEvent.event.startsWith("inventory.")
    ) {
      void load();
    }
  }, [lastWsEvent, activeHousehold?.id, load]);

  const byDate = useMemo(() => {
    const map = new Map<string, InventoryItemDTO[]>();
    for (const item of items) {
      if (!item.expiryDate) continue;
      const list = map.get(item.expiryDate) ?? [];
      list.push(item);
      map.set(item.expiryDate, list);
    }
    return map;
  }, [items]);

  const year = cursor.getMonth() >= 0 ? cursor.getFullYear() : 2026;
  const month = cursor.getMonth();
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells: Array<string | null> = [];
  for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push(
      `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`
    );
  }

  const todayLocal = activeHousehold
    ? getLocalDateString(activeHousehold.timezone)
    : null;
  const monthLabel = cursor.toLocaleString("en-US", {
    month: "long",
    year: "numeric",
  });
  const selectedItems = selectedDate ? (byDate.get(selectedDate) ?? []) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expiration Calendar"
        subtitle={
          activeHousehold
            ? `Timezone: ${activeHousehold.timezone}`
            : "Monthly expiration overview"
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              aria-label="Previous month"
              onClick={() => setCursor(new Date(year, month - 1, 1))}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="min-w-[140px] text-center text-sm font-medium">
              {monthLabel}
            </span>
            <Button
              variant="secondary"
              size="sm"
              aria-label="Next month"
              onClick={() => setCursor(new Date(year, month + 1, 1))}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        }
      />

      {error && <Alert message={error} onDismiss={() => setError(null)} />}
      {isTruncated && (
        <Alert
          variant="info"
          message="Showing the first 2,000 active inventory items on the calendar. Use Inventory filters to search larger pantries."
        />
      )}

      {loading ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="p-4 lg:col-span-2">
            <Skeleton className="h-80 w-full" />
          </Card>
          <Card className="p-5">
            <Skeleton className="h-40 w-full" />
          </Card>
        </div>
      ) : (
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-stone-500 mb-2">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((dateStr, idx) => {
              if (!dateStr) {
                return (
                  <div
                    key={`pad-${year}-${month}-slot-${String(idx).padStart(2, "0")}`}
                    className="h-16"
                  />
                );
              }
              const dayItems = byDate.get(dateStr) ?? [];
              const isSelected = selectedDate === dateStr;
              const isToday = todayLocal === dateStr;
              const dayNum = Number(dateStr.slice(8, 10));
              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => setSelectedDate(dateStr)}
                  className={`flex h-16 flex-col items-start justify-between rounded-lg border p-1.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "border-brand-600 bg-brand-50"
                      : isToday
                        ? "border-brand-600/60 bg-surface ring-1 ring-brand-600/30 hover:bg-stone-50"
                        : "border-stone-200 bg-surface hover:bg-stone-50"
                  }`}
                >
                  <span className="text-xs font-medium text-stone-700">
                    {dayNum}
                  </span>
                  {dayItems.length > 0 && (
                    <span className="inline-flex items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                      {dayItems.length} item{dayItems.length > 1 ? "s" : ""}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-base font-semibold mb-3">
            {selectedDate
              ? `Items expiring on ${formatDate(selectedDate)}`
              : "Select a date"}
          </h2>
          {!selectedDate ? (
            <p className="text-sm text-stone-500">
              Click any date on the calendar to inspect items expiring that day.
            </p>
          ) : selectedItems.length === 0 ? (
            <p className="text-sm text-stone-500">
              No items expire on {formatDate(selectedDate)}.
            </p>
          ) : (
            <div className="space-y-3">
              {selectedItems.map((item) => (
                <Link
                  key={item.id}
                  to={`/inventory/${item.id}`}
                  className="block rounded-lg border border-stone-200 p-3 hover:bg-stone-50"
                >
                  <div className="font-medium text-stone-900">{item.name}</div>
                  <div className="mt-1 flex items-center justify-between text-xs text-stone-500">
                    <span>
                      {item.quantity} {item.unit} · {item.location}
                    </span>
                    <ExpiryBadge
                      status={item.expiryStatus}
                      daysUntilExpiry={item.daysUntilExpiry}
                    />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>
      )}
    </div>
  );
}
