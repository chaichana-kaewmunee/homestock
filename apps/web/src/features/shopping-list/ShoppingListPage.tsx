import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, Trash2 } from "lucide-react";
import type { ShoppingItemDTO } from "@homestock/shared";
import { Button, Card, EmptyState, Input, PageHeader } from "../../components/ui/index";
import { apiRequest } from "../../lib/api";
import { useApp } from "../../lib/context";

export function ShoppingListPage() {
  const { activeHousehold, lastWsEvent } = useApp();
  const [items, setItems] = useState<ShoppingItemDTO[]>([]);
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("pcs");

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    const res = await apiRequest<ShoppingItemDTO[]>(
      `/api/households/${activeHousehold.id}/shopping-list`
    );
    setItems(res.data);
  }, [activeHousehold]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (
      lastWsEvent &&
      lastWsEvent.householdId === activeHousehold?.id &&
      lastWsEvent.event.startsWith("shopping.")
    ) {
      void load();
    }
  }, [lastWsEvent, activeHousehold?.id, load]);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold) return;
    await apiRequest(`/api/households/${activeHousehold.id}/shopping-list`, {
      method: "POST",
      body: JSON.stringify({
        name,
        quantity: Number(quantity),
        unit,
      }),
    });
    setName("");
    setQuantity("1");
    await load();
  };

  const toggleStatus = async (item: ShoppingItemDTO) => {
    if (!activeHousehold) return;
    await apiRequest(
      `/api/households/${activeHousehold.id}/shopping-list/${item.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status: item.status === "pending" ? "purchased" : "pending",
        }),
      }
    );
    await load();
  };

  const remove = async (id: string) => {
    if (!activeHousehold) return;
    await apiRequest(
      `/api/households/${activeHousehold.id}/shopping-list/${id}`,
      { method: "DELETE" }
    );
    await load();
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title="Shopping List"
        subtitle="Keep track of items to buy for your household."
      />

      <Card className="p-5">
        <form onSubmit={handleAdd} className="grid gap-3 sm:grid-cols-12 sm:items-end">
          <div className="sm:col-span-6">
            <Input
              label="Item"
              placeholder="e.g. Whole Milk"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <Input
              label="Qty"
              type="number"
              step="0.001"
              min="0.001"
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <Input
              label="Unit"
              required
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" className="w-full">
              Add
            </Button>
          </div>
        </form>
      </Card>

      {items.length === 0 ? (
        <EmptyState
          title="Shopping list is empty"
          description="Add groceries or supplies you need to restock."
        />
      ) : (
        <Card className="divide-y divide-stone-100">
          {items.map((item) => (
            <div key={item.id} className="flex items-center justify-between px-5 py-3.5">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => toggleStatus(item)}
                  aria-label={`Mark ${item.name} as ${
                    item.status === "pending" ? "purchased" : "pending"
                  }`}
                  className={`flex h-6 w-6 items-center justify-center rounded-full border cursor-pointer ${
                    item.status === "purchased"
                      ? "bg-emerald-600 border-emerald-600 text-white"
                      : "border-stone-300 bg-white"
                  }`}
                >
                  {item.status === "purchased" && <Check className="h-3.5 w-3.5" />}
                </button>
                <div>
                  <span
                    className={`font-medium ${
                      item.status === "purchased"
                        ? "line-through text-stone-400"
                        : "text-stone-900"
                    }`}
                  >
                    {item.name}
                  </span>
                  <span className="ml-2 text-xs text-stone-500">
                    {item.quantity} {item.unit}
                  </span>
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Delete ${item.name}`}
                onClick={() => remove(item.id)}
              >
                <Trash2 className="h-4 w-4 text-rose-600" />
              </Button>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
