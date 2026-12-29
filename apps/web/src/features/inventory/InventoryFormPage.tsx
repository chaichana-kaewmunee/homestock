import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ScanBarcode } from "lucide-react";
import type {
  BarcodeLookupDTO,
  CategoryDTO,
  InventoryItemDTO,
} from "@homestock/shared";
import { BarcodeScannerModal } from "../../components/BarcodeScannerModal";
import {
  Alert,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
  Skeleton,
} from "../../components/ui/index";
import {
  apiRequest,
  ApiClientError,
  createIdempotencyKey,
} from "../../lib/api";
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
  const [barcode, setBarcode] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [lookingUpBarcode, setLookingUpBarcode] = useState(false);
  const [lookupHint, setLookupHint] = useState<string | null>(null);
  const [notes, setNotes] = useState("");

  const handleBarcodeLookup = async (codeToLookup?: string) => {
    if (!activeHousehold) return;
    const code = (codeToLookup ?? barcode).trim();
    if (!code) return;
    setLookingUpBarcode(true);
    setLookupHint(null);
    try {
      const res = await apiRequest<BarcodeLookupDTO>(
        `/api/households/${activeHousehold.id}/inventory/barcode-lookup/${encodeURIComponent(code)}`
      );
      if (res.data.found && res.data.name) {
        if (!name.trim()) setName(res.data.name);
        setLookupHint(
          `Found: ${res.data.name}${res.data.brand ? ` (${res.data.brand})` : ""} [${res.data.source}]`
        );
      } else {
        setLookupHint("No product metadata found for this barcode.");
      }
    } catch {
      setLookupHint("Barcode lookup is temporarily unavailable.");
    } finally {
      setLookingUpBarcode(false);
    }
  };
  const [itemVersion, setItemVersion] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(Boolean(itemId));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!activeHousehold) return;
    let cancelled = false;
    setError(null);
    if (itemId) setLoadingInitial(true);

    const loadForm = async () => {
      try {
        const catRes = await apiRequest<CategoryDTO[]>(
          `/api/households/${activeHousehold.id}/categories`
        );
        if (!cancelled) setCategories(catRes.data);

        if (itemId) {
          const itemRes = await apiRequest<InventoryItemDTO>(
            `/api/households/${activeHousehold.id}/inventory/${itemId}`
          );
          if (!cancelled) {
            const d = itemRes.data;
            setName(d.name);
            setCategoryId(d.categoryId ?? "");
            setLocation(d.location);
            setQuantity(String(d.quantity));
            setUnit(d.unit);
            setLowStockThreshold(String(d.lowStockThreshold));
            setPurchaseDate(d.purchaseDate ?? "");
            setExpiryDate(d.expiryDate ?? "");
            setBarcode(d.barcode ?? "");
            setUnitPrice(
              d.unitPrice !== null && d.unitPrice !== undefined
                ? String(d.unitPrice)
                : ""
            );
            setNotes(d.notes ?? "");
            setItemVersion(d.version);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Unable to load item details."
          );
        }
      } finally {
        if (!cancelled) setLoadingInitial(false);
      }
    };

    void loadForm();
    return () => {
      cancelled = true;
    };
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
              barcode: barcode.trim() || null,
              unitPrice: unitPrice.trim() ? Number(unitPrice) : null,
              notes: notes || null,
              ...(itemVersion !== undefined ? { version: itemVersion } : {}),
            }),
          }
        );
        navigate(`/inventory/${itemId}`);
      } else {
        const res = await apiRequest<InventoryItemDTO>(
          `/api/households/${activeHousehold.id}/inventory`,
          {
            method: "POST",
            idempotencyKey: createIdempotencyKey(),
            body: JSON.stringify({
              name,
              categoryId: categoryId || null,
              location,
              quantity: Number(quantity),
              unit,
              lowStockThreshold: Number(lowStockThreshold),
              purchaseDate: purchaseDate || null,
              expiryDate: expiryDate || null,
              barcode: barcode.trim() || null,
              unitPrice: unitPrice.trim() ? Number(unitPrice) : null,
              notes: notes || null,
            }),
          }
        );
        navigate(`/inventory/${res.data.id}`);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to save item."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <Link
        to={isEdit && itemId ? `/inventory/${itemId}` : "/inventory"}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-stone-900"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        {isEdit ? "Back to item" : "Back to inventory"}
      </Link>

      <PageHeader
        title={isEdit ? "Edit item" : "Add inventory item"}
        subtitle={
          isEdit
            ? "Update item details, storage location, or expiration date."
            : "Add a product to track stock and receive expiration alerts."
        }
      />

      <Card className="p-6">
        {loadingInitial ? (
          <div className="space-y-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          {error && <Alert message={error} onDismiss={() => setError(null)} />}

          <fieldset className="space-y-4">
            <legend className="text-sm font-semibold text-stone-900">
              Item details
            </legend>
            <Input
              label="Item name"
              placeholder="e.g. Fresh milk"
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
                label="Storage location"
                placeholder="e.g. Fridge, Freezer, Pantry"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </div>
          </fieldset>

          <fieldset className="space-y-4 border-t border-stone-200 pt-5">
            <legend className="text-sm font-semibold text-stone-900">
              Stock
            </legend>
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
                placeholder="e.g. pcs, L, kg"
                required
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
              />
              <Input
                label="Low stock threshold"
                type="number"
                step="0.001"
                min="0"
                hint="Set to 0 to disable alerts"
                value={lowStockThreshold}
                onChange={(e) => setLowStockThreshold(e.target.value)}
              />
            </div>
          </fieldset>

          <fieldset className="space-y-4 border-t border-stone-200 pt-5">
            <legend className="text-sm font-semibold text-stone-900">
              Dates and notes
            </legend>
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
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <Input
                      label="Barcode"
                      placeholder="e.g. 8850123456789"
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label="Scan barcode"
                    onClick={() => setScannerOpen(true)}
                  >
                    <ScanBarcode className="h-4 w-4" aria-hidden="true" />
                    Scan
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!barcode.trim() || lookingUpBarcode}
                    onClick={() => void handleBarcodeLookup()}
                  >
                    {lookingUpBarcode ? "Looking up..." : "Auto-fill"}
                  </Button>
                </div>
                {lookupHint && (
                  <p className="text-xs text-stone-600">{lookupHint}</p>
                )}
              </div>
              <Input
                label="Unit price (optional)"
                type="number"
                step="0.01"
                min="0"
                placeholder="e.g. 45.00"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
              />
            </div>
            <Input
              label="Notes"
              placeholder="Optional storage tip or brand detail"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </fieldset>

          <BarcodeScannerModal
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            onDetected={(code) => {
              setBarcode(code);
              void handleBarcodeLookup(code);
            }}
          />

          <div className="flex flex-wrap gap-2 border-t border-stone-200 pt-5">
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
        )}
      </Card>
    </div>
  );
}
