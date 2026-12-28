import { useCallback, useEffect, useState } from "react";
import type {
  NotificationDTO,
  NotificationPreferencesDTO,
  PaginationMeta,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Skeleton,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

export function NotificationsPage() {
  const { activeHousehold, lastWsEvent, notifyReadStateChanged } = useApp();
  const [items, setItems] = useState<NotificationDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [page, setPage] = useState(1);
  const [prefs, setPrefs] = useState<NotificationPreferencesDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setLoading(true);
    setError(null);
    try {
      const [notifRes, prefRes] = await Promise.all([
        apiRequest<NotificationDTO[], PaginationMeta>(
          `/api/households/${activeHousehold.id}/notifications?page=${page}&pageSize=20`
        ),
        apiRequest<NotificationPreferencesDTO>(
          `/api/households/${activeHousehold.id}/notification-preferences`
        ),
      ]);
      setItems(notifRes.data);
      setMeta(notifRes.meta);
      setPrefs(prefRes.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load notifications."
      );
    } finally {
      setLoading(false);
    }
  }, [activeHousehold, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (
      lastWsEvent &&
      lastWsEvent.householdId === activeHousehold?.id &&
      lastWsEvent.event.startsWith("notification.")
    ) {
      void load();
    }
  }, [lastWsEvent, activeHousehold?.id, load]);

  const markRead = async (id: string) => {
    if (!activeHousehold) return;
    setError(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/notifications/${id}/read`,
        { method: "POST" }
      );
      notifyReadStateChanged();
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to mark notification as read."
      );
    }
  };

  const markAllRead = async () => {
    if (!activeHousehold) return;
    setError(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/notifications/read-all`,
        { method: "POST" }
      );
      notifyReadStateChanged();
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to mark notifications as read."
      );
    }
  };

  const togglePref = async (
    key: "expiringSoonEnabled" | "expiredEnabled" | "lowStockEnabled"
  ) => {
    if (!activeHousehold || !prefs) return;
    setError(null);
    try {
      const res = await apiRequest<NotificationPreferencesDTO>(
        `/api/households/${activeHousehold.id}/notification-preferences`,
        {
          method: "PATCH",
          body: JSON.stringify({ [key]: !prefs[key] }),
        }
      );
      setPrefs(res.data);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to update alert preferences."
      );
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Notifications"
        subtitle="Stay informed about expiring items and low stock."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void markAllRead()}>
            Mark all read
          </Button>
        }
      />

      {error && <Alert message={error} onDismiss={() => setError(null)} />}

      {prefs && (
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-stone-900 mb-3">
            Alert Preferences
          </h2>
          <div className="flex flex-wrap gap-6 text-sm">
            {(
              [
                ["expiringSoonEnabled", "Expiring soon"],
                ["expiredEnabled", "Expired items"],
                ["lowStockEnabled", "Low stock"],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="inline-flex items-center gap-2 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={prefs[key]}
                  onChange={() => void togglePref(key)}
                  className="h-4 w-4 rounded border-stone-300 text-emerald-700"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </Card>
      )}

      {loading ? (
        <Card className="p-5 space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-2/3" />
        </Card>
      ) : items.length === 0 ? (
        <EmptyState
          title="All caught up"
          description="You have no notifications for this household."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y divide-stone-100">
            {items.map((n) => (
              <div
                key={n.id}
                className={`flex items-start justify-between gap-4 p-4 ${
                  n.isRead ? "bg-white" : "bg-emerald-50/40"
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-stone-900">{n.title}</span>
                    {!n.isRead && (
                      <span
                        className="h-2 w-2 rounded-full bg-emerald-600"
                        role="img"
                        aria-label="Unread"
                      />
                    )}
                  </div>
                  <p className="text-sm text-stone-600 mt-0.5">{n.message}</p>
                  <p className="text-xs text-stone-400 mt-1">
                    {new Date(n.createdAt).toLocaleString()}
                  </p>
                </div>
                {!n.isRead && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void markRead(n.id)}
                  >
                    Mark read
                  </Button>
                )}
              </div>
            ))}
          </div>

          {meta && meta.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-stone-200 px-4 py-3 text-sm">
              <span className="text-stone-600 tabular-nums">
                Page {meta.page} of {meta.totalPages} ({meta.total} alerts)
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
