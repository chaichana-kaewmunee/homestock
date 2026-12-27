import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { InventoryItemDTO } from "@homestock/shared";
import { Button, Card, ExpiryBadge, PageHeader } from "../../components/ui/index";
import { apiRequest } from "../../lib/api";
import { useApp } from "../../lib/context";

export function CalendarPage() {
  const { activeHousehold } = useApp();
  const [items, setItems] = useState<InventoryItemDTO[]>([]);
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    const res = await apiRequest<InventoryItemDTO[]>(
      `/api/households/${activeHousehold.id}/inventory?pageSize=100`
    );
    setItems(res.data);
  }, [activeHousehold]);

  useEffect(() => {
    void load();
  }, [load]);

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

  const year = cursor.getFullYear();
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
              const dayNum = Number(dateStr.slice(8, 10));
              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => setSelectedDate(dateStr)}
                  className={`flex h-16 flex-col items-start justify-between rounded-lg border p-1.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "border-emerald-600 bg-emerald-50"
                      : "border-stone-200 bg-white hover:bg-stone-50"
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
            {selectedDate ? `Items expiring on ${selectedDate}` : "Select a date"}
          </h2>
          {!selectedDate ? (
            <p className="text-sm text-stone-500">
              Click any date on the calendar to inspect items expiring that day.
            </p>
          ) : selectedItems.length === 0 ? (
            <p className="text-sm text-stone-500">
              No items expire on {selectedDate}.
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
    </div>
  );
}
