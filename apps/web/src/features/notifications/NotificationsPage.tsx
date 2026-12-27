import { useCallback, useEffect, useState } from "react";
import type {
  NotificationDTO,
  NotificationPreferencesDTO,
} from "@homestock/shared";
import { Button, Card, EmptyState, PageHeader } from "../../components/ui/index";
import { apiRequest } from "../../lib/api";
import { useApp } from "../../lib/context";

export function NotificationsPage() {
  const { activeHousehold, lastWsEvent } = useApp();
  const [items, setItems] = useState<NotificationDTO[]>([]);
  const [prefs, setPrefs] = useState<NotificationPreferencesDTO | null>(null);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    const [notifRes, prefRes] = await Promise.all([
      apiRequest<NotificationDTO[]>(
        `/api/households/${activeHousehold.id}/notifications?pageSize=50`
      ),
      apiRequest<NotificationPreferencesDTO>(
        `/api/households/${activeHousehold.id}/notification-preferences`
      ),
    ]);
    setItems(notifRes.data);
    setPrefs(prefRes.data);
  }, [activeHousehold]);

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
    await apiRequest(
      `/api/households/${activeHousehold.id}/notifications/${id}/read`,
      { method: "POST" }
    );
    await load();
  };

  const markAllRead = async () => {
    if (!activeHousehold) return;
    await apiRequest(
      `/api/households/${activeHousehold.id}/notifications/read-all`,
      { method: "POST" }
    );
    await load();
  };

  const togglePref = async (
    key: "expiringSoonEnabled" | "expiredEnabled" | "lowStockEnabled"
  ) => {
    if (!activeHousehold || !prefs) return;
    const res = await apiRequest<NotificationPreferencesDTO>(
      `/api/households/${activeHousehold.id}/notification-preferences`,
      {
        method: "PATCH",
        body: JSON.stringify({ [key]: !prefs[key] }),
      }
    );
    setPrefs(res.data);
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Notifications"
        subtitle="Stay informed about expiring items and low stock."
        actions={
          <Button variant="secondary" size="sm" onClick={markAllRead}>
            Mark all read
          </Button>
        }
      />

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
              <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs[key]}
                  onChange={() => togglePref(key)}
                  className="h-4 w-4 rounded border-stone-300 text-emerald-700"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </Card>
      )}

      {items.length === 0 ? (
        <EmptyState
          title="All caught up"
          description="You have no notifications for this household."
        />
      ) : (
        <Card className="divide-y divide-stone-100">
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
                <Button size="sm" variant="ghost" onClick={() => markRead(n.id)}>
                  Mark read
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
