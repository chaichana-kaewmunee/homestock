import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  HouseholdDTO,
  UserDTO,
  WsEventEnvelope,
} from "@homestock/shared";
import { apiRequest } from "./api";

export type WsStatus = "disconnected" | "connecting" | "connected";

interface AppContextValue {
  user: UserDTO | null;
  authLoading: boolean;
  households: HouseholdDTO[];
  activeHousehold: HouseholdDTO | null;
  wsStatus: WsStatus;
  lastWsEvent: WsEventEnvelope | null;
  notificationsRevision: number;
  setUser: (user: UserDTO | null) => void;
  selectHousehold: (householdId: string) => void;
  refreshSession: () => Promise<void>;
  refreshHouseholds: () => Promise<HouseholdDTO[]>;
  notifyReadStateChanged: () => void;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);
const ACTIVE_HOUSEHOLD_KEY = "homestock_active_household_id";
const OFFLINE_API_CACHE = "homestock-offline-api-v1";

function clearOfflineAuthState(): void {
  try {
    localStorage.removeItem(ACTIVE_HOUSEHOLD_KEY);
  } catch {
    // Ignore storage errors
  }
  if (typeof caches !== "undefined" && typeof caches.delete === "function") {
    void caches.delete(OFFLINE_API_CACHE).catch(() => {});
  }
  if (typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: "CLEAR_API_CACHE" });
  }
}

function clearHouseholdOfflineCache(householdId: string): void {
  if (typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({
      type: "CLEAR_HOUSEHOLD_API_CACHE",
      householdId,
    });
  }
  if (typeof caches !== "undefined" && typeof caches.open === "function") {
    const prefix = `/api/v1/households/${householdId}/`;
    void caches
      .open(OFFLINE_API_CACHE)
      .then(async (cache) => {
        const keys = await cache.keys();
        await Promise.all(
          keys
            .filter((req) => new URL(req.url).pathname.startsWith(prefix))
            .map((req) => cache.delete(req))
        );
      })
      .catch(() => {});
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [households, setHouseholds] = useState<HouseholdDTO[]>([]);
  const [activeHouseholdId, setActiveHouseholdId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_HOUSEHOLD_KEY);
    } catch {
      return null;
    }
  });
  const [wsStatus, setWsStatus] = useState<WsStatus>("disconnected");
  const [lastWsEvent, setLastWsEvent] = useState<WsEventEnvelope | null>(null);
  const [notificationsRevision, setNotificationsRevision] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const ws4001RetriesRef = useRef(0);

  const notifyReadStateChanged = useCallback(() => {
    setNotificationsRevision((r) => r + 1);
  }, []);

  const selectHousehold = useCallback((householdId: string) => {
    setActiveHouseholdId(householdId);
    try {
      localStorage.setItem(ACTIVE_HOUSEHOLD_KEY, householdId);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const prevHouseholdIdsRef = useRef<string[]>([]);

  const refreshHouseholds = useCallback(async (): Promise<HouseholdDTO[]> => {
    const res = await apiRequest<HouseholdDTO[]>("/api/households");
    // SA-15: Purge offline CacheStorage entries for any household the user lost access to
    const nextIds = new Set(res.data.map((h) => h.id));
    for (const prevId of prevHouseholdIdsRef.current) {
      if (!nextIds.has(prevId)) {
        clearHouseholdOfflineCache(prevId);
      }
    }
    prevHouseholdIdsRef.current = res.data.map((h) => h.id);
    setHouseholds(res.data);
    setActiveHouseholdId((prev) => {
      if (prev && res.data.some((h) => h.id === prev)) return prev;
      const first = res.data[0]?.id ?? null;
      if (first) {
        try {
          localStorage.setItem(ACTIVE_HOUSEHOLD_KEY, first);
        } catch {
          // Ignore storage errors
        }
      } else {
        try {
          localStorage.removeItem(ACTIVE_HOUSEHOLD_KEY);
        } catch {
          // Ignore storage errors
        }
      }
      return first;
    });
    return res.data;
  }, []);

  const refreshSession = useCallback(async () => {
    setAuthLoading(true);
    try {
      const res = await apiRequest<{ user: UserDTO }>("/api/auth/me");
      setUser(res.data.user);
      await refreshHouseholds();
    } catch {
      setUser(null);
      setHouseholds([]);
      setActiveHouseholdId(null);
      clearOfflineAuthState();
    } finally {
      setAuthLoading(false);
    }
  }, [refreshHouseholds]);

  const logout = useCallback(async () => {
    try {
      await apiRequest("/api/auth/logout", { method: "POST" });
    } catch {
      // Still clear local UI state
    }
    setUser(null);
    setHouseholds([]);
    setActiveHouseholdId(null);
    clearOfflineAuthState();
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  // WebSocket lifecycle with exponential backoff reconnection
  useEffect(() => {
    const wsEnabled =
      typeof import.meta === "undefined" ||
      import.meta.env?.VITE_WS_ENABLED !== "false";
    if (!wsEnabled || !user || !activeHouseholdId) {
      setWsStatus("disconnected");
      return;
    }

    let cancelled = false;

    const connect = async () => {
      if (cancelled) return;
      setWsStatus("connecting");
      const customWsUrl =
        typeof import.meta !== "undefined" && import.meta.env?.VITE_WS_URL
          ? String(import.meta.env.VITE_WS_URL).trim()
          : "";
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const targetUrl = customWsUrl || `${protocol}//${window.location.host}/ws`;

      // SA-05: For cross-origin WS URLs (e.g., Vercel -> Railway), obtain a short-lived
      // single-use ticket via same-origin API so cookies never need broad Domain scope.
      let authTicket: string | null = null;
      if (customWsUrl) {
        try {
          const ticketRes = await apiRequest<{ ticket: string }>(
            "/api/auth/ws-ticket",
            { method: "POST" }
          );
          authTicket = ticketRes.data.ticket;
        } catch {
          if (!cancelled) setWsStatus("disconnected");
          return;
        }
        if (cancelled) return;
      }

      const ws = new WebSocket(targetUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        reconnectAttemptRef.current = 0;
        ws4001RetriesRef.current = 0;
        setWsStatus("connected");
        if (authTicket) {
          // Wait for connection.ready before sending subscribe so async auth cannot race
          ws.send(JSON.stringify({ action: "auth", ticket: authTicket }));
          return;
        }
        ws.send(
          JSON.stringify({
            action: "subscribe",
            householdId: activeHouseholdId,
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WsEventEnvelope;
          if (parsed?.event) {
            if (authTicket && parsed.event === "connection.ready") {
              ws.send(
                JSON.stringify({
                  action: "subscribe",
                  householdId: activeHouseholdId,
                })
              );
            }
            setLastWsEvent(parsed);
            if (parsed.event === "household.member.updated") {
              void refreshHouseholds().catch(() => {
                // Handled on next authenticated request if session also ended
              });
            }
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onclose = (event) => {
        if (cancelled) return;
        setWsStatus("disconnected");
        // Close code 4001 indicates server-side session revocation or rotation.
        // Re-verify /api/auth/me silently (no full-page authLoading flash) and cap
        // retries so a proxy/WS mismatch cannot loop indefinitely (DR-03).
        if (event.code === 4001) {
          if (ws4001RetriesRef.current >= 2) {
            return;
          }
          ws4001RetriesRef.current += 1;
          void apiRequest<{ user: UserDTO }>("/api/auth/me")
            .then((res) => {
              if (cancelled) return;
              setUser(res.data.user);
              return refreshHouseholds();
            })
            .catch(() => {
              if (cancelled) return;
              setUser(null);
              setHouseholds([]);
              setActiveHouseholdId(null);
              clearOfflineAuthState();
            });
          return;
        }
        const attempt = reconnectAttemptRef.current;
        reconnectAttemptRef.current = Math.min(attempt + 1, 6);
        const delayMs = Math.min(1000 * 2 ** attempt, 30_000);
        reconnectTimerRef.current = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [user, activeHouseholdId, refreshHouseholds]);

  const activeHousehold =
    households.find((h) => h.id === activeHouseholdId) ?? null;

  return (
    <AppContext.Provider
      value={{
        user,
        authLoading,
        households,
        activeHousehold,
        wsStatus,
        lastWsEvent,
        notificationsRevision,
        setUser,
        selectHousehold,
        refreshSession,
        refreshHouseholds,
        notifyReadStateChanged,
        logout,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
