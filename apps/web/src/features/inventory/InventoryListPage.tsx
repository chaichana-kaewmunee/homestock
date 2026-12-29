import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Plus,
  Printer,
  RotateCcw,
  ScanBarcode,
  Search,
  X,
} from "lucide-react";
import { BarcodeScannerModal } from "../../components/BarcodeScannerModal";
import type {
  CategoryDTO,
  InventoryItemDTO,
  PaginationMeta,
  RestockResultDTO,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ExpiryBadge,
  Input,
  PageHeader,
  Select,
  Skeleton,
} from "../../components/ui/index";
import { apiRequest, ApiClientError, downloadCsv } from "../../lib/api";
import { formatDate } from "../../lib/date";
import { useApp } from "../../lib/context";
import { useI18n } from "../../lib/i18n";

export function InventoryListPage() {
  const { activeHousehold, lastWsEvent } = useApp();
  const { t } = useI18n();
  const [restocking, setRestocking] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = useState<InventoryItemDTO[]>([]);
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [barcodeFilter, setBarcodeFilter] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [expiryStatus, setExpiryStatus] = useState(
    searchParams.get("expiryStatus") ?? ""
  );
  const [lowStockOnly, setLowStockOnly] = useState(
    searchParams.get("lowStockOnly") === "true"
  );

  // Sync URL query params -> filter state on external navigation (DEF-12)
  useEffect(() => {
    const urlExpiry = searchParams.get("expiryStatus") ?? "";
    const urlLowStock = searchParams.get("lowStockOnly") === "true";
    setExpiryStatus((prev) => (prev === urlExpiry ? prev : urlExpiry));
    setLowStockOnly((prev) => (prev === urlLowStock ? prev : urlLowStock));
  }, [searchParams]);

  const updateUrlFilters = useCallback(
    (nextExpiry: string, nextLowStock: boolean) => {
      const nextParams = new URLSearchParams();
      if (nextExpiry) nextParams.set("expiryStatus", nextExpiry);
      if (nextLowStock) nextParams.set("lowStockOnly", "true");
      setSearchParams(nextParams, { replace: true });
    },
    [setSearchParams]
  );
  const [includeArchived, setIncludeArchived] = useState(false);
  const [sortBy, setSortBy] = useState("expiryDate");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Debounce search input to prevent spamming API requests
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setSearch(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "20",
      sortBy,
      sortDir,
    });
    if (search) params.set("search", search);
    if (barcodeFilter) params.set("barcode", barcodeFilter);
    if (categoryId) params.set("categoryId", categoryId);
    if (locationFilter) params.set("location", locationFilter);
    if (expiryStatus) params.set("expiryStatus", expiryStatus);
    if (lowStockOnly) params.set("lowStockOnly", "true");
    if (includeArchived) params.set("includeArchived", "true");

    try {
      const [invRes, catRes, locRes] = await Promise.all([
        apiRequest<InventoryItemDTO[], PaginationMeta>(
          `/api/households/${activeHousehold.id}/inventory?${params.toString()}`
        ),
        apiRequest<CategoryDTO[]>(
          `/api/households/${activeHousehold.id}/categories`
        ),
        apiRequest<string[]>(
          `/api/households/${activeHousehold.id}/inventory/locations`
        ),
      ]);
      setItems(invRes.data);
      setMeta(invRes.meta);
      setCategories(catRes.data);
      setLocations(locRes.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to load inventory."
      );
    } finally {
      setLoading(false);
    }
  }, [
    activeHousehold,
    page,
    search,
    barcodeFilter,
    categoryId,
    locationFilter,
    expiryStatus,
    lowStockOnly,
    includeArchived,
    sortBy,
    sortDir,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (lastWsEvent && lastWsEvent.householdId === activeHousehold?.id) {
      void load();
    }
  }, [lastWsEvent, activeHousehold?.id, load]);

  const handleRestore = async (item: InventoryItemDTO) => {
    if (!activeHousehold) return;
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/inventory/${item.id}/restore`,
        { method: "POST" }
      );
      setFeedback(`Restored "${item.name}".`);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to restore item."
      );
    }
  };

  const hasFilters = Boolean(
    search ||
      barcodeFilter ||
      categoryId ||
      locationFilter ||
      expiryStatus ||
      lowStockOnly ||
      includeArchived
  );

  const clearFilters = () => {
    setSearchInput("");
    setSearch("");
    setBarcodeFilter("");
    setCategoryId("");
    setLocationFilter("");
    setExpiryStatus("");
    setLowStockOnly(false);
    setIncludeArchived(false);
    setPage(1);
    setSearchParams({});
  };

  const handleExportCsv = () => {
    if (!activeHousehold) return;
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (barcodeFilter) params.set("barcode", barcodeFilter);
    if (categoryId) params.set("categoryId", categoryId);
    if (locationFilter) params.set("location", locationFilter);
    if (expiryStatus) params.set("expiryStatus", expiryStatus);
    if (lowStockOnly) params.set("lowStockOnly", "true");
    if (includeArchived) params.set("includeArchived", "true");
    void downloadCsv(
      `/api/households/${activeHousehold.id}/inventory/export?${params.toString()}`,
      "homestock-inventory.csv"
    ).catch((err) =>
      setError(
        err instanceof ApiClientError ? err.message : "Unable to export CSV."
      )
    );
  };

  const handleSmartRestock = async () => {
    if (!activeHousehold) return;
    setError(null);
    setFeedback(null);
    setRestocking(true);
    try {
      const res = await apiRequest<RestockResultDTO>(
        `/api/households/${activeHousehold.id}/inventory/restock-to-shopping-list`,
        { method: "POST" }
      );
      setFeedback(
        res.data.addedCount > 0
          ? `Added ${res.data.addedCount} item(s) to shopping list${res.data.skippedCount > 0 ? ` (${res.data.skippedCount} already pending)` : ""}.`
          : "All low-stock or expired items are already on your shopping list."
      );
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
    <div className="space-y-6">
      <PageHeader
        title={t("inventory.title")}
        subtitle={t("inventory.subtitle")}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={restocking}
              onClick={() => void handleSmartRestock()}
            >
              {restocking ? "Adding..." : t("inventory.restock")}
            </Button>
            <Button variant="secondary" onClick={() => setScannerOpen(true)}>
              <ScanBarcode className="h-4 w-4" aria-hidden="true" />
              {t("inventory.scanBarcode")}
            </Button>
            <Button variant="secondary" onClick={handleExportCsv}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {t("inventory.exportCsv")}
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              {t("inventory.printPdf")}
            </Button>
            <Link to="/inventory/new">
              <Button>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t("inventory.addItem")}
              </Button>
            </Link>
          </>
        }
      />
      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => {
          setPage(1);
          setBarcodeFilter(code);
        }}
      />

      <Card className="p-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-stone-400"
              aria-hidden="true"
            />
            <Input
              aria-label="Search inventory"
              placeholder="Search items..."
              className="pl-9"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <Select
            aria-label="Filter by category"
            value={categoryId}
            onChange={(e) => {
              setPage(1);
              setCategoryId(e.target.value);
            }}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by location"
            value={locationFilter}
            onChange={(e) => {
              setPage(1);
              setLocationFilter(e.target.value);
            }}
          >
            <option value="">All locations</option>
            {locations.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by expiry status"
            value={expiryStatus}
            onChange={(e) => {
              const next = e.target.value;
              setPage(1);
              setExpiryStatus(next);
              updateUrlFilters(next, lowStockOnly);
            }}
          >
            <option value="">All expiry statuses</option>
            <option value="expired">Expired</option>
            <option value="expiring_soon">Expiring soon</option>
            <option value="normal">Fresh</option>
            <option value="no_expiry">No expiry</option>
          </Select>
          <div className="flex gap-2">
            <Select
              aria-label="Sort items"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
            >
              <option value="expiryDate">Sort by expiry date</option>
              <option value="name">Sort by name</option>
              <option value="quantity">Sort by quantity</option>
              <option value="updatedAt">Recently updated</option>
            </Select>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label={`Sort ${sortDir === "asc" ? "descending" : "ascending"}`}
              onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
            >
              {sortDir === "asc" ? (
                <ArrowUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-5">
            <label className="inline-flex items-center gap-2 text-sm text-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={lowStockOnly}
                onChange={(e) => {
                  const next = e.target.checked;
                  setPage(1);
                  setLowStockOnly(next);
                  updateUrlFilters(expiryStatus, next);
                }}
                className="h-4 w-4 rounded border-stone-300 text-brand-600"
              />
              <span>Low stock only</span>
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => {
                  setPage(1);
                  setIncludeArchived(e.target.checked);
                }}
                className="h-4 w-4 rounded border-stone-300 text-brand-600"
              />
              <span>Show archived</span>
            </label>
          </div>
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Clear filters
            </Button>
          )}
        </div>
      </Card>

      {error && <Alert message={error} onDismiss={() => setError(null)} />}
      {feedback && (
        <Alert
          variant="success"
          message={feedback}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {loading ? (
        <Card className="p-6 space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-2/3" />
        </Card>
      ) : items.length === 0 ? (
        <EmptyState
          title={hasFilters ? "No matching items" : "Your pantry is empty"}
          description={
            hasFilters
              ? "Clear or adjust your filters to see other items in this household."
              : "Add your first item to track quantities and expiration dates."
          }
          action={
            hasFilters ? (
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : (
              <Link to="/inventory/new">
                <Button>Add first item</Button>
              </Link>
            )
          }
        />
      ) : (
        <Card className="overflow-hidden">
          {/* Mobile card list (avoids horizontal scrolling on 375px viewports) */}
          <div className="divide-y divide-stone-100 md:hidden">
            {items.map((item) => (
              <div key={item.id} className="p-4 hover:bg-stone-50">
                <div className="flex items-start justify-between gap-2">
                  <Link to={`/inventory/${item.id}`} className="min-w-0 flex-1">
                    <div className="font-medium text-stone-900 truncate">
                      {item.name}
                      {item.archivedAt && (
                        <span className="ml-2 rounded bg-stone-200 px-1.5 py-0.5 text-[11px] font-medium text-stone-700">
                          Archived
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-stone-500">
                      {item.location}
                      {item.categoryName ? ` — ${item.categoryName}` : ""}
                    </div>
                  </Link>
                  <ExpiryBadge
                    status={item.expiryStatus}
                    daysUntilExpiry={item.daysUntilExpiry}
                  />
                </div>
                <div className="mt-2.5 flex items-center justify-between text-sm tabular-nums">
                  <span
                    className={
                      item.isLowStock
                        ? "font-semibold text-orange-700"
                        : "text-stone-800"
                    }
                  >
                    {item.quantity} {item.unit}
                    {item.isLowStock ? " (Low)" : ""}
                  </span>
                  {item.archivedAt ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleRestore(item)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Restore
                    </Button>
                  ) : (
                    <span className="text-xs text-stone-500">
                      {formatDate(item.expiryDate, "No expiry date")}
                    </span>
                  )}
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
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Quantity</th>
                  <th className="px-4 py-3">Expiry status</th>
                  <th className="px-4 py-3">Expiry date</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className={`hover:bg-stone-50 ${
                      item.archivedAt ? "opacity-75" : ""
                    }`}
                  >
                    <td className="px-4 py-3 font-medium text-stone-900">
                      <Link
                        to={`/inventory/${item.id}`}
                        className="hover:text-brand-700 hover:underline"
                      >
                        {item.name}
                      </Link>
                      {item.archivedAt && (
                        <span className="ml-2 rounded bg-stone-200 px-1.5 py-0.5 text-[11px] font-medium text-stone-700">
                          Archived
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-stone-600">
                      {item.categoryName ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-stone-600">{item.location}</td>
                    <td className="px-4 py-3 tabular-nums">
                      <span
                        className={
                          item.isLowStock
                            ? "font-semibold text-orange-700"
                            : "text-stone-900"
                        }
                      >
                        {item.quantity} {item.unit}
                      </span>
                      {item.isLowStock && (
                        <span className="ml-2 rounded border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-xs font-medium text-orange-700">
                          Low
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <ExpiryBadge
                        status={item.expiryStatus}
                        daysUntilExpiry={item.daysUntilExpiry}
                      />
                    </td>
                    <td className="px-4 py-3 text-stone-600 tabular-nums">
                      {formatDate(item.expiryDate)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {item.archivedAt && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleRestore(item)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            Restore
                          </Button>
                        )}
                        <Link to={`/inventory/${item.id}`}>
                          <Button variant="ghost" size="sm">
                            View
                          </Button>
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {meta && meta.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-stone-200 px-4 py-3 text-sm">
              <span className="text-stone-600 tabular-nums">
                Page {meta.page} of {meta.totalPages} ({meta.total} items)
              </span>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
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
