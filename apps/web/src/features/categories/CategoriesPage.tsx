import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import type { CategoryDTO } from "@homestock/shared";
import { Alert, Button, Card, Input, PageHeader } from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

export function CategoriesPage() {
  const { activeHousehold } = useApp();
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [name, setName] = useState("");
  const [color, setColor] = useState("#10b981");
  const [error, setError] = useState<string | null>(null);
  const canManage =
    activeHousehold?.role === "owner" || activeHousehold?.role === "admin";

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    const res = await apiRequest<CategoryDTO[]>(
      `/api/households/${activeHousehold.id}/categories`
    );
    setCategories(res.data);
  }, [activeHousehold]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold) return;
    setError(null);
    try {
      await apiRequest(`/api/households/${activeHousehold.id}/categories`, {
        method: "POST",
        body: JSON.stringify({ name, color, icon: "package" }),
      });
      setName("");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to create category"
      );
    }
  };

  const handleDelete = async (id: string) => {
    if (!activeHousehold) return;
    setError(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/categories/${id}`,
        { method: "DELETE" }
      );
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Cannot delete category"
      );
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title="Categories"
        subtitle="Organize your household inventory by category."
      />
      {error && <Alert message={error} />}

      {canManage && (
        <Card className="p-5">
          <form onSubmit={handleCreate} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Input
                label="Category name"
                placeholder="e.g. Beverages"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <label
                htmlFor="category-color"
                className="block text-sm font-medium text-stone-700 mb-1"
              >
                Color
              </label>
              <input
                id="category-color"
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-16 rounded border border-stone-300 cursor-pointer"
              />
            </div>
            <Button type="submit">Add category</Button>
          </form>
        </Card>
      )}

      <Card className="divide-y divide-stone-100">
        {categories.length === 0 ? (
          <p className="p-6 text-sm text-stone-500 text-center">No categories yet.</p>
        ) : (
          categories.map((cat) => (
            <div key={cat.id} className="flex items-center justify-between px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span
                  className="h-4 w-4 rounded-full"
                  style={{ backgroundColor: cat.color }}
                  aria-hidden="true"
                />
                <span className="font-medium text-stone-900">{cat.name}</span>
              </div>
              {canManage && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete ${cat.name}`}
                  onClick={() => handleDelete(cat.id)}
                >
                  <Trash2 className="h-4 w-4 text-rose-600" />
                </Button>
              )}
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
