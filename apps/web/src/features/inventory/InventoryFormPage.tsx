import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { CategoryDTO, InventoryItemDTO } from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

export function InventoryFormPage() {
  const { activeHousehold } = useApp();
  const { itemId } = useParams();
  const isEdit = Boolean(itemId);
  const navigate = useNavigate();

  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [location, setLocation] = useState("Pantry");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("pcs");
  const [lowStockThreshold, setLowStockThreshold] = useState("0");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!activeHousehold) return;
    void apiRequest<CategoryDTO[]>(
      `/api/households/${activeHousehold.id}/categories`
    ).then((r) => setCategories(r.data));

    if (itemId) {
      void apiRequest<InventoryItemDTO>(
        `/api/households/${activeHousehold.id}/inventory/${itemId}`
      ).then((r) => {
        const d = r.data;
        setName(d.name);
        setCategoryId(d.categoryId ?? "");
        setLocation(d.location);
        setQuantity(String(d.quantity));
        setUnit(d.unit);
        setLowStockThreshold(String(d.lowStockThreshold));
        setPurchaseDate(d.purchaseDate ?? "");
        setExpiryDate(d.expiryDate ?? "");
        setNotes(d.notes ?? "");
      });
    }
  }, [activeHousehold, itemId]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold) return;
    setError(null);
    setSaving(true);
    try {
      if (isEdit && itemId) {
        await apiRequest(
          `/api/households/${activeHousehold.id}/inventory/${itemId}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              name,
              categoryId: categoryId || null,
              location,
              unit,
              lowStockThreshold: Number(lowStockThreshold),
              purchaseDate: purchaseDate || null,
              expiryDate: expiryDate || null,
              notes: notes || null,
            }),
          }
        );
        navigate(`/inventory/${itemId}`);
      } else {
        const res = await apiRequest<InventoryItemDTO>(
          `/api/households/${activeHousehold.id}/inventory`,
          {
            method: "POST",
            body: JSON.stringify({
              name,
              categoryId: categoryId || null,
              location,
              quantity: Number(quantity),
              unit,
              lowStockThreshold: Number(lowStockThreshold),
              purchaseDate: purchaseDate || null,
              expiryDate: expiryDate || null,
              notes: notes || null,
            }),
          }
        );
        navigate(`/inventory/${res.data.id}`);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to save item"
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title={isEdit ? "Edit Item" : "Add Inventory Item"} />
      <Card className="p-6">
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <Alert message={error} />}
          <Input
            label="Item name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">Uncategorized</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input
              label="Location"
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {!isEdit && (
              <Input
                label="Initial quantity"
                type="number"
                step="0.001"
                min="0.001"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            )}
            <Input
              label="Unit"
              required
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            />
            <Input
              label="Low stock threshold"
              type="number"
              step="0.001"
              min="0"
              value={lowStockThreshold}
              onChange={(e) => setLowStockThreshold(e.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Purchase date"
              type="date"
              value={purchaseDate}
              onChange={(e) => setPurchaseDate(e.target.value)}
            />
            <Input
              label="Expiry date"
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
            />
          </div>
          <Input
            label="Notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : isEdit ? "Save changes" : "Create item"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => navigate(-1)}
            >
              Cancel
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
