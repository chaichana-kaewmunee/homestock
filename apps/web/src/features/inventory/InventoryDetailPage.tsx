import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type {
  InventoryItemDTO,
  InventoryMovementDTO,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  ExpiryBadge,
  Input,
  Modal,
  PageHeader,
  Select,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

export function InventoryDetailPage() {
  const { activeHousehold } = useApp();
  const { itemId } = useParams();
  const navigate = useNavigate();

  const [item, setItem] = useState<InventoryItemDTO | null>(null);
  const [movements, setMovements] = useState<InventoryMovementDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adjustOpen, setAdjustOpen] = useState(false);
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
        err instanceof ApiClientError ? err.message : "Failed to load item"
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
    const numeric = Number(changeValue);
    const signedChange =
      movementType === "consumption" || movementType === "decrease"
        ? -Math.abs(numeric)
        : numeric;

    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/inventory/${itemId}/adjust`,
        {
          method: "POST",
          body: JSON.stringify({
            movementType,
            quantityChange: signedChange,
            reason: reason || null,
          }),
        }
      );
      setAdjustOpen(false);
      setReason("");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Adjustment failed"
      );
    }
  };

  const handleArchive = async () => {
    if (!activeHousehold || !itemId) return;
    await apiRequest(
      `/api/households/${activeHousehold.id}/inventory/${itemId}`,
      { method: "DELETE" }
    );
    navigate("/inventory");
  };

  if (!item) {
    return error ? <Alert message={error} /> : <p className="text-sm text-stone-500">Loading...</p>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={item.name}
        subtitle={`${item.location} · ${item.categoryName ?? "Uncategorized"}`}
        actions={
          <>
            <Button onClick={() => setAdjustOpen(true)}>Adjust quantity</Button>
            <Link to={`/inventory/${item.id}/edit`}>
              <Button variant="secondary">Edit</Button>
            </Link>
            <Button variant="danger" onClick={handleArchive}>
              Archive
            </Button>
          </>
        }
      />

      {error && <Alert message={error} />}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <p className="text-xs font-medium uppercase text-stone-500">Quantity</p>
          <p className="mt-1 text-2xl font-semibold">
            {item.quantity} {item.unit}
          </p>
          <p className="text-xs text-stone-500 mt-1">
            Low stock threshold: {item.lowStockThreshold} {item.unit}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium uppercase text-stone-500">Expiry Status</p>
          <div className="mt-2">
            <ExpiryBadge
              status={item.expiryStatus}
              daysUntilExpiry={item.daysUntilExpiry}
            />
          </div>
          <p className="text-xs text-stone-500 mt-2">
            Expiry date: {item.expiryDate ?? "Not set"}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium uppercase text-stone-500">Notes</p>
          <p className="mt-1 text-sm text-stone-700">{item.notes || "No notes"}</p>
        </Card>
      </div>

      <Card className="p-6">
        <h2 className="text-base font-semibold mb-4">Movement History</h2>
        <div className="divide-y divide-stone-100">
          {movements.map((m) => (
            <div key={m.id} className="flex items-center justify-between py-3 text-sm">
              <div>
                <span className="font-medium text-stone-900">{m.movementType}</span>
                <span className="ml-2 text-stone-500">
                  {m.quantityBefore} → {m.quantityAfter}
                </span>
                {m.reason && <p className="text-xs text-stone-500">{m.reason}</p>}
              </div>
              <div className="text-right">
                <span
                  className={`font-semibold ${
                    m.quantityChange >= 0 ? "text-emerald-700" : "text-rose-700"
                  }`}
                >
                  {m.quantityChange >= 0 ? "+" : ""}
                  {m.quantityChange}
                </span>
                <p className="text-xs text-stone-400">
                  {new Date(m.createdAt).toLocaleString()}
                </p>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Modal
        open={adjustOpen}
        title="Adjust Quantity"
        onClose={() => setAdjustOpen(false)}
      >
        <form onSubmit={handleAdjust} className="space-y-4">
          <Select
            label="Movement type"
            value={movementType}
            onChange={(e) => setMovementType(e.target.value)}
          >
            <option value="consumption">Consumption (-)</option>
            <option value="decrease">Decrease (-)</option>
            <option value="increase">Increase (+)</option>
            <option value="adjustment">Adjustment (+/-)</option>
            <option value="correction">Correction (+/-)</option>
          </Select>
          <Input
            label="Amount"
            type="number"
            step="0.001"
            required
            value={changeValue}
            onChange={(e) => setChangeValue(e.target.value)}
          />
          <Input
            label="Reason (optional)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAdjustOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit">Apply</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
