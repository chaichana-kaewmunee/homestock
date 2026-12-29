import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Check, Link2, Pencil, Trash2 } from "lucide-react";
import type {
  RestockResultDTO,
  ShoppingItemDTO,
  ShoppingItemStatus,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  PageHeader,
  Skeleton,
} from "../../components/ui/index";
import {
  apiRequest,
  ApiClientError,
  createIdempotencyKey,
} from "../../lib/api";
import { useApp } from "../../lib/context";
import { useI18n } from "../../lib/i18n";

type FilterStatus = "all" | ShoppingItemStatus;

export function ShoppingListPage() {
  const { activeHousehold, lastWsEvent } = useApp();
  const { t } = useI18n();
  const [restocking, setRestocking] = useState(false);
  const [restockFeedback, setRestockFeedback] = useState<string | null>(null);
  const [items, setItems] = useState<ShoppingItemDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<FilterStatus>("all");
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("pcs");
  const [notes, setNotes] = useState("");
  const [editing, setEditing] = useState<ShoppingItemDTO | null>(null);
  const [editName, setEditName] = useState("");
  const [editQuantity, setEditQuantity] = useState("1");
  const [editUnit, setEditUnit] = useState("pcs");
  const [editNotes, setEditNotes] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ShoppingItemDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setLoading(true);
    setError(null);
    const qs = statusFilter === "all" ? "" : `?status=${statusFilter}`;
    try {
      const res = await apiRequest<ShoppingItemDTO[]>(
        `/api/households/${activeHousehold.id}/shopping-list${qs}`
      );
      setItems(res.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load shopping list."
      );
    } finally {
      setLoading(false);
    }
  }, [activeHousehold, statusFilter]);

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
    if (!activeHousehold || adding) return;
    setAdding(true);
    setError(null);
    try {
      await apiRequest(`/api/households/${activeHousehold.id}/shopping-list`, {
        method: "POST",
        idempotencyKey: createIdempotencyKey(),
        body: JSON.stringify({
          name,
          quantity: Number(quantity),
          unit,
          notes: notes.trim() || null,
        }),
      });
      setName("");
      setQuantity("1");
      setNotes("");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to add shopping item."
      );
    } finally {
      setAdding(false);
    }
  };

  const openEdit = (item: ShoppingItemDTO) => {
    setEditing(item);
    setEditName(item.name);
    setEditQuantity(String(item.quantity));
    setEditUnit(item.unit);
    setEditNotes(item.notes ?? "");
  };

  const handleEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold || !editing) return;
    setSavingEdit(true);
    setError(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/shopping-list/${editing.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: editName,
            quantity: Number(editQuantity),
            unit: editUnit,
            notes: editNotes.trim() || null,
            ...(editing.version !== undefined
              ? { version: editing.version }
              : {}),
          }),
        }
      );
      setEditing(null);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to update shopping item."
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const toggleStatus = async (item: ShoppingItemDTO) => {
    if (!activeHousehold) return;
    setError(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/shopping-list/${item.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: item.status === "pending" ? "purchased" : "pending",
            ...(item.version !== undefined ? { version: item.version } : {}),
          }),
        }
      );
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to update status."
      );
    }
  };

  const confirmRemove = async () => {
    if (!activeHousehold || !deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/shopping-list/${deleteTarget.id}`,
        { method: "DELETE" }
      );
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to remove item."
      );
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleSmartRestock = async () => {
    if (!activeHousehold) return;
    setError(null);
    setRestockFeedback(null);
    setRestocking(true);
    try {
      const res = await apiRequest<RestockResultDTO>(
        `/api/households/${activeHousehold.id}/inventory/restock-to-shopping-list`,
        { method: "POST" }
      );
      setRestockFeedback(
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

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title={t("shopping.title")}
        subtitle={t("shopping.subtitle")}
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={restocking}
            onClick={() => void handleSmartRestock()}
          >
            {restocking ? "Adding..." : t("shopping.restock")}
          </Button>
        }
      />
      {error && <Alert message={error} onDismiss={() => setError(null)} />}
      {restockFeedback && (
        <Alert
          variant="success"
          message={restockFeedback}
          onDismiss={() => setRestockFeedback(null)}
        />
      )}

      <Card className="p-5">
        <form onSubmit={handleAdd} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-12 sm:items-end">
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
              <Button type="submit" className="w-full" disabled={adding}>
                {adding ? "Adding..." : "Add"}
              </Button>
            </div>
          </div>
          <Input
            label="Notes"
            placeholder="Optional brand, size, or store note"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </form>
      </Card>

      <div className="flex items-center gap-2" role="tablist" aria-label="Filter shopping items">
        {(
          [
            ["all", "All"],
            ["pending", "Pending"],
            ["purchased", "Purchased"],
          ] as const
        ).map(([val, label]) => (
          <Button
            key={val}
            type="button"
            role="tab"
            aria-selected={statusFilter === val}
            variant={statusFilter === val ? "primary" : "secondary"}
            size="sm"
            onClick={() => setStatusFilter(val)}
          >
            {label}
          </Button>
        ))}
      </div>

      {loading ? (
        <Card className="p-5 space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-2/3" />
        </Card>
      ) : items.length === 0 ? (
        <EmptyState
          title="Shopping list is empty"
          description={
            statusFilter === "all"
              ? "Add groceries or supplies you need to restock."
              : `No ${statusFilter} items found.`
          }
        />
      ) : (
        <Card className="divide-y divide-stone-100">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between px-5 py-3.5"
            >
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void toggleStatus(item)}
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
                    <span className="ml-2 text-xs text-stone-500 tabular-nums">
                      {item.quantity} {item.unit}
                    </span>
                  </div>
                  {item.inventoryItemId && item.inventoryItemName && (
                    <Link
                      to={`/inventory/${item.inventoryItemId}`}
                      className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline"
                    >
                      <Link2 className="h-3 w-3" aria-hidden="true" />
                      <span>Linked: {item.inventoryItemName}</span>
                    </Link>
                  )}
                  {item.notes && (
                    <p className="text-xs text-stone-500 mt-0.5">{item.notes}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Edit ${item.name}`}
                  onClick={() => openEdit(item)}
                >
                  <Pencil className="h-4 w-4 text-stone-600" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete ${item.name}`}
                  onClick={() => setDeleteTarget(item)}
                >
                  <Trash2 className="h-4 w-4 text-rose-600" />
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      <Modal
        open={Boolean(editing)}
        title="Edit shopping item"
        onClose={() => setEditing(null)}
      >
        <form onSubmit={handleEdit} className="space-y-4">
          <Input
            label="Item"
            required
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Quantity"
              type="number"
              step="0.001"
              min="0.001"
              required
              value={editQuantity}
              onChange={(e) => setEditQuantity(e.target.value)}
            />
            <Input
              label="Unit"
              required
              value={editUnit}
              onChange={(e) => setEditUnit(e.target.value)}
            />
          </div>
          <Input
            label="Notes"
            placeholder="Optional brand, size, or store note"
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditing(null)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={savingEdit}>
              {savingEdit ? "Saving..." : "Save changes"}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove "${deleteTarget?.name ?? ""}"?`}
        description="This item will be removed from your household shopping list."
        confirmLabel="Remove item"
        variant="danger"
        loading={deleting}
        onConfirm={confirmRemove}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
