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
  setUser: (user: UserDTO | null) => void;
  selectHousehold: (householdId: string) => void;
  refreshSession: () => Promise<void>;
  refreshHouseholds: () => Promise<HouseholdDTO[]>;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);
const ACTIVE_HOUSEHOLD_KEY = "homestock_active_household_id";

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
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);

  const selectHousehold = useCallback((householdId: string) => {
    setActiveHouseholdId(householdId);
    try {
      localStorage.setItem(ACTIVE_HOUSEHOLD_KEY, householdId);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const refreshHouseholds = useCallback(async (): Promise<HouseholdDTO[]> => {
    const res = await apiRequest<HouseholdDTO[]>("/api/households");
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
    if (!user || !activeHouseholdId) {
      setWsStatus("disconnected");
      return;
    }

    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      setWsStatus("connecting");
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        reconnectAttemptRef.current = 0;
        setWsStatus("connected");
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
          if (parsed && parsed.event) {
            setLastWsEvent(parsed);
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setWsStatus("disconnected");
        const attempt = reconnectAttemptRef.current;
        reconnectAttemptRef.current = Math.min(attempt + 1, 6);
        const delayMs = Math.min(1000 * 2 ** attempt, 30_000);
        reconnectTimerRef.current = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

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
  }, [user, activeHouseholdId]);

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
        setUser,
        selectHousehold,
        refreshSession,
        refreshHouseholds,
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
