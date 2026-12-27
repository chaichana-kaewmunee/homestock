import { useCallback, useEffect, useState } from "react";
import type { InventoryMovementDTO, PaginationMeta } from "@homestock/shared";
import { Button, Card, EmptyState, PageHeader } from "../../components/ui/index";
import { apiRequest } from "../../lib/api";
import { useApp } from "../../lib/context";

export function MovementsPage() {
  const { activeHousehold } = useApp();
  const [items, setItems] = useState<InventoryMovementDTO[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    const res = await apiRequest<InventoryMovementDTO[], PaginationMeta>(
      `/api/households/${activeHousehold.id}/movements?page=${page}&pageSize=20`
    );
    setItems(res.data);
    setMeta(res.meta);
  }, [activeHousehold, page]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory Movement History"
        subtitle="Immutable audit ledger of every stock change."
      />
      {items.length === 0 ? (
        <EmptyState
          title="No movements recorded"
          description="Quantity changes will appear here automatically."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-xs font-medium uppercase text-stone-500">
                <tr>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Before → After</th>
                  <th className="px-4 py-3">Change</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {items.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3 font-medium">{m.itemName}</td>
                    <td className="px-4 py-3">{m.movementType}</td>
                    <td className="px-4 py-3">
                      {m.quantityBefore} → {m.quantityAfter}
                    </td>
                    <td
                      className={`px-4 py-3 font-semibold ${
                        m.quantityChange >= 0 ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {m.quantityChange >= 0 ? "+" : ""}
                      {m.quantityChange}
                    </td>
                    <td className="px-4 py-3 text-stone-600">
                      {m.actorName ?? "System"}
                    </td>
                    <td className="px-4 py-3 text-stone-500 text-xs">
                      {new Date(m.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {meta && meta.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-stone-200 px-4 py-3 text-sm">
              <span className="text-stone-500">
                Page {meta.page} of {meta.totalPages}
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
