import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Apple,
  Box,
  Coffee,
  Droplets,
  Package,
  Pencil,
  Pill,
  ShoppingBag,
  Sparkles,
  Trash2,
  Utensils,
} from "lucide-react";
import type { CategoryDTO } from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";
import { useI18n } from "../../lib/i18n";

const CATEGORY_ICONS = [
  { key: "package", label: "Package", Icon: Package },
  { key: "utensils", label: "Food & Pantry", Icon: Utensils },
  { key: "apple", label: "Produce", Icon: Apple },
  { key: "coffee", label: "Beverages", Icon: Coffee },
  { key: "droplets", label: "Liquids", Icon: Droplets },
  { key: "sparkles", label: "Cleaning", Icon: Sparkles },
  { key: "pill", label: "Medicine", Icon: Pill },
  { key: "shopping-bag", label: "Household", Icon: ShoppingBag },
  { key: "box", label: "Storage", Icon: Box },
] as const;

function renderCategoryIcon(iconKey: string) {
  const match = CATEGORY_ICONS.find((i) => i.key === iconKey);
  const Icon = match?.Icon ?? Package;
  return <Icon className="h-4 w-4 text-white" aria-hidden="true" />;
}

export function CategoriesPage() {
  const { activeHousehold } = useApp();
  const { t } = useI18n();
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [color, setColor] = useState("#10b981");
  const [icon, setIcon] = useState("package");
  const [editing, setEditing] = useState<CategoryDTO | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState("#10b981");
  const [editIcon, setEditIcon] = useState("package");
  const [savingEdit, setSavingEdit] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CategoryDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canManage =
    activeHousehold?.role === "owner" || activeHousehold?.role === "admin";

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setLoading(true);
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
    } finally {
      setLoading(false);
    }
  }, [activeHousehold]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold || creating) return;
    setCreating(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/households/${activeHousehold.id}/categories`, {
        method: "POST",
        body: JSON.stringify({ name, color, icon }),
      });
      setName("");
      setIcon("package");
      setFeedback("Category added.");
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to create category"
      );
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (cat: CategoryDTO) => {
    setEditing(cat);
    setEditName(cat.name);
    setEditColor(cat.color);
    setEditIcon(cat.icon || "package");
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
          body: JSON.stringify({
            name: editName,
            color: editColor,
            icon: editIcon,
            ...(editing.version !== undefined
              ? { version: editing.version }
              : {}),
          }),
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
        title={t("categories.title")}
        subtitle={t("categories.subtitle")}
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
            className="grid gap-3 sm:grid-cols-12 sm:items-end"
          >
            <div className="sm:col-span-5">
              <Input
                label="Category name"
                placeholder="e.g. Beverages"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="sm:col-span-3">
              <Select
                label="Icon"
                value={icon}
                onChange={(e) => setIcon(e.target.value)}
              >
                {CATEGORY_ICONS.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="sm:col-span-2">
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
                className="h-10 w-full rounded border border-stone-300 cursor-pointer"
              />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" className="w-full" disabled={creating}>
                {creating ? "Adding..." : "Add"}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {loading ? (
        <Card className="p-5 space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-2/3" />
        </Card>
      ) : (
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
                    className="flex h-8 w-8 items-center justify-center rounded-lg"
                    style={{ backgroundColor: cat.color }}
                    aria-hidden="true"
                  >
                    {renderCategoryIcon(cat.icon)}
                  </span>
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
      )}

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
          <Select
            label="Icon"
            value={editIcon}
            onChange={(e) => setEditIcon(e.target.value)}
          >
            {CATEGORY_ICONS.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </Select>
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
