import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type {
  InventoryMovementDTO,
  MovementType,
  PaginationMeta,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Skeleton,
} from "../../components/ui/index";
import { Download, Printer } from "lucide-react";
import { apiRequest, ApiClientError, downloadCsv } from "../../lib/api";
import { formatDateTime } from "../../lib/date";
import { useApp } from "../../lib/context";

const MOVEMENT_LABELS: Record<MovementType, string> = {
  initial_stock: "Initial stock",
  increase: "Added",
  decrease: "Removed",
  adjustment: "Adjusted",
  consumption: "Consumed",
  correction: "Corrected",
};

export function MovementsPage() {
  const { activeHousehold } = useApp();
  const [items, setItems] = useState<InventoryMovementDTO[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<InventoryMovementDTO[], PaginationMeta>(
        `/api/households/${activeHousehold.id}/movements?page=${page}&pageSize=20`
      );
      setItems(res.data);
      setMeta(res.meta);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load movement history."
      );
    } finally {
      setLoading(false);
    }
  }, [activeHousehold, page]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Movement history"
        subtitle="Record of every stock addition, consumption, and adjustment."
        actions={
          activeHousehold ? (
            <>
              <Button
                variant="secondary"
                onClick={() =>
                  void downloadCsv(
                    `/api/households/${activeHousehold.id}/movements/export`,
                    "homestock-movements.csv"
                  ).catch((err) =>
                    setError(
                      err instanceof ApiClientError
                        ? err.message
                        : "Unable to export movements CSV."
                    )
                  )
                }
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Export CSV
              </Button>
              <Button variant="secondary" onClick={() => window.print()}>
                <Printer className="h-4 w-4" aria-hidden="true" />
                Print / PDF
              </Button>
            </>
          ) : undefined
        }
      />

      {error && <Alert message={error} onDismiss={() => setError(null)} />}

      {loading ? (
        <Card className="p-6 space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-3/4" />
        </Card>
      ) : items.length === 0 ? (
        <EmptyState
          title="No movements recorded"
          description="Quantity changes will appear here automatically as you update your inventory."
        />
      ) : (
        <Card className="overflow-hidden">
          {/* Mobile card list (avoids horizontal scrolling on 375px viewports) */}
          <div className="divide-y divide-stone-100 md:hidden">
            {items.map((m) => (
              <div key={m.id} className="p-4 space-y-1.5 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={`/inventory/${m.inventoryItemId}`}
                    className="font-medium text-stone-900 hover:text-brand-700 hover:underline truncate"
                  >
                    {m.itemName}
                  </Link>
                  <span
                    className={`shrink-0 font-semibold tabular-nums ${
                      m.quantityChange >= 0
                        ? "text-success-fg"
                        : "text-danger-fg"
                    }`}
                  >
                    {m.quantityChange >= 0 ? "+" : ""}
                    {m.quantityChange}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-stone-600">
                  <span className="inline-block rounded bg-stone-100 px-2 py-0.5 font-medium text-stone-700">
                    {MOVEMENT_LABELS[m.movementType]}
                  </span>
                  <span className="tabular-nums">
                    {m.quantityBefore} to {m.quantityAfter}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-stone-500">
                  <span>{m.actorName ?? "System"}</span>
                  <span>{formatDateTime(m.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-xs font-medium text-stone-600">
                <tr>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Before and after</th>
                  <th className="px-4 py-3">Change</th>
                  <th className="px-4 py-3">By</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {items.map((m) => (
                  <tr key={m.id} className="hover:bg-stone-50">
                    <td className="px-4 py-3 font-medium">
                      <Link
                        to={`/inventory/${m.inventoryItemId}`}
                        className="text-stone-900 hover:text-brand-700 hover:underline"
                      >
                        {m.itemName}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-block rounded bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700">
                        {MOVEMENT_LABELS[m.movementType]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-stone-600 tabular-nums">
                      {m.quantityBefore} to {m.quantityAfter}
                    </td>
                    <td
                      className={`px-4 py-3 font-semibold tabular-nums ${
                        m.quantityChange >= 0
                          ? "text-success-fg"
                          : "text-danger-fg"
                      }`}
                    >
                      {m.quantityChange >= 0 ? "+" : ""}
                      {m.quantityChange}
                    </td>
                    <td className="px-4 py-3 text-stone-600">
                      {m.actorName ?? "System"}
                    </td>
                    <td className="px-4 py-3 text-xs text-stone-500 tabular-nums">
                      {formatDateTime(m.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {meta && meta.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-stone-200 px-4 py-3 text-sm">
              <span className="text-stone-600 tabular-nums">
                Page {meta.page} of {meta.totalPages} ({meta.total} entries)
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page >= meta.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
