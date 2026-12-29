import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, MinusCircle, RotateCcw, ShoppingCart } from "lucide-react";
import type {
  InventoryItemDTO,
  InventoryMovementDTO,
  MovementType,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  ExpiryBadge,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
} from "../../components/ui/index";
import {
  apiRequest,
  ApiClientError,
  createIdempotencyKey,
} from "../../lib/api";
import { formatDate, formatDateTime } from "../../lib/date";
import { useApp } from "../../lib/context";

const MOVEMENT_LABELS: Record<MovementType, string> = {
  initial_stock: "Initial stock",
  increase: "Added",
  decrease: "Removed",
  adjustment: "Adjusted",
  consumption: "Consumed",
  correction: "Corrected",
};

export function InventoryDetailPage() {
  const { activeHousehold } = useApp();
  const { itemId } = useParams();
  const navigate = useNavigate();

  const [item, setItem] = useState<InventoryItemDTO | null>(null);
  const [movements, setMovements] = useState<InventoryMovementDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [consuming, setConsuming] = useState(false);
  const [addingToList, setAddingToList] = useState(false);
  const [savingAdjust, setSavingAdjust] = useState(false);
  const [movementType, setMovementType] = useState("consumption");
  const [changeValue, setChangeValue] = useState("1");
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    if (!activeHousehold || !itemId) return;
    try {
      const [itemRes, movRes] = await Promise.all([
        apiRequest<InventoryItemDTO>(
          `/api/households/${activeHousehold.id}/inventory/${itemId}`
        ),
        apiRequest<InventoryMovementDTO[]>(
          `/api/households/${activeHousehold.id}/movements?inventoryItemId=${itemId}&pageSize=50`
        ),
      ]);
      setItem(itemRes.data);
      setMovements(movRes.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to load item."
      );
    }
  }, [activeHousehold, itemId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold || !itemId) return;
    setError(null);
    setFeedback(null);
    setSavingAdjust(true);

    const numeric = Number(changeValue);
    if (!Number.isFinite(numeric) || Math.abs(numeric) < 0.001) {
      setError("Amount must be at least 0.001.");
      setSavingAdjust(false);
      return;
    }
    const signedChange =
      movementType === "consumption" || movementType === "decrease"
        ? -Math.abs(numeric)
        : movementType === "increase"
          ? Math.abs(numeric)
          : numeric;

    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/inventory/${itemId}/adjust`,
        {
          method: "POST",
          idempotencyKey: createIdempotencyKey(),
          body: JSON.stringify({
            movementType,
            quantityChange: signedChange,
            reason: reason || null,
          }),
        }
      );
      setAdjustOpen(false);
      setReason("");
      setFeedback("Quantity updated.");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to update quantity."
      );
    } finally {
      setSavingAdjust(false);
    }
  };

  const handleQuickConsume = async () => {
    if (!activeHousehold || !itemId) return;
    setConsuming(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/inventory/${itemId}/consume`,
        {
          method: "POST",
          idempotencyKey: createIdempotencyKey(),
          body: JSON.stringify({ quantity: 1, reason: "Quick consume" }),
        }
      );
      setFeedback("Consumed 1 unit.");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to consume item."
      );
    } finally {
      setConsuming(false);
    }
  };

  const handleAddToShoppingList = async () => {
    if (!activeHousehold || !item) return;
    setAddingToList(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/households/${activeHousehold.id}/shopping-list`, {
        method: "POST",
        idempotencyKey: createIdempotencyKey(),
        body: JSON.stringify({
          name: item.name,
          quantity: Math.max(1, item.lowStockThreshold || 1),
          unit: item.unit,
          inventoryItemId: item.id,
        }),
      });
      setFeedback(`Added "${item.name}" to your shopping list.`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to add to shopping list."
      );
    } finally {
      setAddingToList(false);
    }
  };

  const handleRestore = async () => {
    if (!activeHousehold || !itemId) return;
    setRestoring(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/inventory/${itemId}/restore`,
        { method: "POST" }
      );
      setFeedback("Item restored to active inventory.");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to restore item."
      );
    } finally {
      setRestoring(false);
    }
  };

  const handleArchive = async () => {
    if (!activeHousehold || !itemId) return;
    setArchiving(true);
    setError(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/inventory/${itemId}`,
        { method: "DELETE" }
      );
      navigate("/inventory");
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to archive item."
      );
      setArchiveOpen(false);
    } finally {
      setArchiving(false);
    }
  };

  if (!item) {
    return error ? (
      <Alert message={error} />
    ) : (
      <div className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const isArchived = Boolean(item.archivedAt);

  return (
    <div className="space-y-6">
      <Link
        to="/inventory"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-stone-900"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to inventory
      </Link>

      <PageHeader
        title={item.name}
        subtitle={`${item.location} — ${item.categoryName ?? "Uncategorized"}`}
        actions={
          isArchived ? (
            <Button onClick={() => void handleRestore()} disabled={restoring}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              {restoring ? "Restoring..." : "Restore item"}
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                disabled={consuming || item.quantity < 1}
                onClick={() => void handleQuickConsume()}
              >
                <MinusCircle className="h-4 w-4" aria-hidden="true" />
                {consuming ? "Updating..." : "Consume 1"}
              </Button>
              <Button onClick={() => setAdjustOpen(true)}>Adjust quantity</Button>
              <Button
                variant="secondary"
                disabled={addingToList}
                onClick={() => void handleAddToShoppingList()}
              >
                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                {addingToList ? "Adding..." : "To shopping list"}
              </Button>
              <Link to={`/inventory/${item.id}/edit`}>
                <Button variant="secondary">Edit item</Button>
              </Link>
              <Button variant="danger" onClick={() => setArchiveOpen(true)}>
                Archive
              </Button>
            </>
          )
        }
      />

      {isArchived && (
        <Alert
          variant="info"
          message="This item is archived and hidden from your active inventory list. Restore it to resume tracking."
        />
      )}
      {error && <Alert message={error} onDismiss={() => setError(null)} />}
      {feedback && (
        <Alert
          variant="success"
          message={feedback}
          onDismiss={() => setFeedback(null)}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <p className="text-sm font-medium text-stone-600">Current quantity</p>
          <p className="mt-1 text-2xl font-semibold text-stone-900 tabular-nums">
            {item.quantity} {item.unit}
          </p>
          <p className="mt-1 text-xs text-stone-500 tabular-nums">
            Low stock threshold: {item.lowStockThreshold} {item.unit}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-sm font-medium text-stone-600">Expiry status</p>
          <div className="mt-2">
            <ExpiryBadge
              status={item.expiryStatus}
              daysUntilExpiry={item.daysUntilExpiry}
            />
          </div>
          <p className="mt-2 text-xs text-stone-500 tabular-nums">
            Expiry date: {formatDate(item.expiryDate, "Not set")}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-sm font-medium text-stone-600">Notes</p>
          <p className="mt-1 text-sm text-stone-700 leading-relaxed">
            {item.notes || "No notes added."}
          </p>
        </Card>
      </div>

      <Card className="p-6">
        <h2 className="mb-4 text-base font-semibold text-stone-900">
          Movement history
        </h2>
        <div className="divide-y divide-stone-100">
          {movements.map((m) => (
            <div
              key={m.id}
              className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <span className="font-medium text-stone-900">
                  {MOVEMENT_LABELS[m.movementType]}
                </span>
                <span className="ml-2 text-stone-500 tabular-nums">
                  {m.quantityBefore} to {m.quantityAfter}
                </span>
                {m.reason && <p className="text-xs text-stone-500">{m.reason}</p>}
              </div>
              <div className="sm:text-right tabular-nums">
                <span
                  className={`font-semibold ${
                    m.quantityChange >= 0 ? "text-success-fg" : "text-danger-fg"
                  }`}
                >
                  {m.quantityChange >= 0 ? "+" : ""}
                  {m.quantityChange}
                </span>
                <p className="text-xs text-stone-500">
                  {formatDateTime(m.createdAt)}
                </p>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Modal
        open={adjustOpen}
        title="Adjust quantity"
        onClose={() => setAdjustOpen(false)}
      >
        <form onSubmit={handleAdjust} className="space-y-4">
          <Select
            label="Movement type"
            value={movementType}
            onChange={(e) => setMovementType(e.target.value)}
          >
            <option value="consumption">Consumed (-)</option>
            <option value="decrease">Removed (-)</option>
            <option value="increase">Added (+)</option>
            <option value="adjustment">Adjusted (+/-)</option>
            <option value="correction">Corrected (+/-)</option>
          </Select>
          <Input
            label="Amount"
            type="number"
            step="0.001"
            min={
              movementType === "increase" ||
              movementType === "consumption" ||
              movementType === "decrease"
                ? "0.001"
                : undefined
            }
            required
            value={changeValue}
            onChange={(e) => setChangeValue(e.target.value)}
          />
          <Input
            label="Reason"
            placeholder="Optional note for history"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAdjustOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={savingAdjust}>
              {savingAdjust ? "Updating..." : "Update quantity"}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={archiveOpen}
        title={`Archive "${item.name}"?`}
        description="This item will be hidden from your active inventory list. Its movement history stays preserved and you can restore it later."
        confirmLabel="Archive item"
        variant="danger"
        loading={archiving}
        onConfirm={handleArchive}
        onCancel={() => setArchiveOpen(false)}
      />
    </div>
  );
}
