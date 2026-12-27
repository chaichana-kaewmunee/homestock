import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Pencil, Trash2 } from "lucide-react";
import type { CategoryDTO } from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Input,
  Modal,
  PageHeader,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

export function CategoriesPage() {
  const { activeHousehold } = useApp();
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [name, setName] = useState("");
  const [color, setColor] = useState("#10b981");
  const [editing, setEditing] = useState<CategoryDTO | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState("#10b981");
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CategoryDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canManage =
    activeHousehold?.role === "owner" || activeHousehold?.role === "admin";

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setError(null);
    try {
      const res = await apiRequest<CategoryDTO[]>(
        `/api/households/${activeHousehold.id}/categories`
      );
      setCategories(res.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load categories."
      );
    }
  }, [activeHousehold]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold) return;
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/households/${activeHousehold.id}/categories`, {
        method: "POST",
        body: JSON.stringify({ name, color, icon: "package" }),
      });
      setName("");
      setFeedback("Category added.");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to create category"
      );
    }
  };

  const openEdit = (cat: CategoryDTO) => {
    setEditing(cat);
    setEditName(cat.name);
    setEditColor(cat.color);
  };

  const handleUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold || !editing) return;
    setSavingEdit(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/categories/${editing.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ name: editName, color: editColor }),
        }
      );
      setEditing(null);
      setFeedback("Category updated.");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to update category."
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!activeHousehold || !deleteTarget) return;
    setDeleting(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/categories/${deleteTarget.id}`,
        { method: "DELETE" }
      );
      setDeleteTarget(null);
      setFeedback("Category deleted.");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Cannot delete category"
      );
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title="Categories"
        subtitle="Organize your household inventory by category."
      />
      {error && <Alert message={error} onDismiss={() => setError(null)} />}
      {feedback && (
        <Alert
          variant="success"
          message={feedback}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {canManage && (
        <Card className="p-5">
          <form
            onSubmit={handleCreate}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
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
          <p className="p-6 text-sm text-stone-500 text-center">
            No categories yet.
          </p>
        ) : (
          categories.map((cat) => (
            <div
              key={cat.id}
              className="flex items-center justify-between px-5 py-3.5"
            >
              <div className="flex items-center gap-3">
                <span
                  className="h-4 w-4 rounded-full"
                  style={{ backgroundColor: cat.color }}
                  aria-hidden="true"
                />
                <span className="font-medium text-stone-900">{cat.name}</span>
              </div>
              {canManage && (
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Edit ${cat.name}`}
                    onClick={() => openEdit(cat)}
                  >
                    <Pencil className="h-4 w-4 text-stone-600" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Delete ${cat.name}`}
                    onClick={() => setDeleteTarget(cat)}
                  >
                    <Trash2 className="h-4 w-4 text-rose-600" />
                  </Button>
                </div>
              )}
            </div>
          ))
        )}
      </Card>

      <Modal
        open={Boolean(editing)}
        title="Edit category"
        onClose={() => setEditing(null)}
      >
        <form onSubmit={handleUpdate} className="space-y-4">
          <Input
            label="Category name"
            required
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
          />
          <div>
            <label
              htmlFor="edit-category-color"
              className="block text-sm font-medium text-stone-700 mb-1"
            >
              Color
            </label>
            <input
              id="edit-category-color"
              type="color"
              value={editColor}
              onChange={(e) => setEditColor(e.target.value)}
              className="h-9 w-16 rounded border border-stone-300 cursor-pointer"
            />
          </div>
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
        title={`Delete "${deleteTarget?.name ?? ""}"?`}
        description="Categories currently assigned to inventory items cannot be deleted until reassigned."
        confirmLabel="Delete category"
        variant="danger"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
