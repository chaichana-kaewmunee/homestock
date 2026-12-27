import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Plus, Search } from "lucide-react";
import type {
  CategoryDTO,
  InventoryItemDTO,
  PaginationMeta,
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
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

export function InventoryListPage() {
  const { activeHousehold, lastWsEvent } = useApp();
  const [searchParams] = useSearchParams();
  const [items, setItems] = useState<InventoryItemDTO[]>([]);
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [expiryStatus, setExpiryStatus] = useState(
    searchParams.get("expiryStatus") ?? ""
  );
  const [sortBy, setSortBy] = useState("expiryDate");
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "20",
      sortBy,
      sortDir: "asc",
    });
    if (search.trim()) params.set("search", search.trim());
    if (categoryId) params.set("categoryId", categoryId);
    if (expiryStatus) params.set("expiryStatus", expiryStatus);
    if (searchParams.get("lowStockOnly") === "true") {
      params.set("lowStockOnly", "true");
    }

    try {
      const [invRes, catRes] = await Promise.all([
        apiRequest<InventoryItemDTO[], PaginationMeta>(
          `/api/households/${activeHousehold.id}/inventory?${params.toString()}`
        ),
        apiRequest<CategoryDTO[]>(
          `/api/households/${activeHousehold.id}/categories`
        ),
      ]);
      setItems(invRes.data);
      setMeta(invRes.meta);
      setCategories(catRes.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to load inventory"
      );
    } finally {
      setLoading(false);
    }
  }, [activeHousehold, page, search, categoryId, expiryStatus, sortBy, searchParams]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (lastWsEvent && lastWsEvent.householdId === activeHousehold?.id) {
      void load();
    }
  }, [lastWsEvent, activeHousehold?.id, load]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        subtitle="Manage household items, track quantities, and monitor expiration dates."
        actions={
          <Link to="/inventory/new">
            <Button>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add item
            </Button>
          </Link>
        }
      />

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-stone-400"
              aria-hidden="true"
            />
            <Input
              aria-label="Search inventory"
              placeholder="Search items..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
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
            aria-label="Filter by expiry status"
            value={expiryStatus}
            onChange={(e) => {
              setPage(1);
              setExpiryStatus(e.target.value);
            }}
          >
            <option value="">All expiry statuses</option>
            <option value="expired">Expired</option>
            <option value="expiring_soon">Expiring soon</option>
            <option value="normal">Fresh</option>
            <option value="no_expiry">No expiry</option>
          </Select>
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
        </div>
      </Card>

      {error && <Alert message={error} />}

      {!loading && items.length === 0 ? (
        <EmptyState
          title="No items found"
          description="Try adjusting your filters or add a new item to your household inventory."
          action={
            <Link to="/inventory/new">
              <Button>Add first item</Button>
            </Link>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-xs font-medium uppercase tracking-wide text-stone-500">
                <tr>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Quantity</th>
                  <th className="px-4 py-3">Expiry</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-stone-50">
                    <td className="px-4 py-3 font-medium text-stone-900">
                      <Link
                        to={`/inventory/${item.id}`}
                        className="hover:text-emerald-700 hover:underline"
                      >
                        {item.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-stone-600">
                      {item.categoryName ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-stone-600">{item.location}</td>
                    <td className="px-4 py-3">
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
                        <span className="ml-2 text-xs rounded bg-orange-50 px-1.5 py-0.5 text-orange-700 border border-orange-200">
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
                    <td className="px-4 py-3 text-right">
                      <Link to={`/inventory/${item.id}`}>
                        <Button variant="ghost" size="sm">
                          View
                        </Button>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {meta && meta.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-stone-200 px-4 py-3 text-sm">
              <span className="text-stone-500">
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
