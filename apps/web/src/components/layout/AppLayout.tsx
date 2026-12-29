import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import type { DashboardSummaryDTO, HouseholdRole } from "@homestock/shared";
import {
  Bell,
  Calendar,
  History,
  Home,
  Languages,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings,
  ShoppingCart,
  Tag,
  User,
  Users,
  X,
} from "lucide-react";
import { apiRequest } from "../../lib/api";
import { useApp } from "../../lib/context";
import { useI18n, type MessageKey } from "../../lib/i18n";

interface NavItem {
  to: string;
  labelKey: MessageKey;
  icon: typeof LayoutDashboard;
  allowedRoles?: readonly HouseholdRole[];
}

const ROLE_LABEL_KEYS: Record<HouseholdRole, MessageKey> = {
  owner: "role.owner",
  admin: "role.admin",
  member: "role.member",
};

const NAV_GROUPS: Array<{ labelKey: MessageKey; items: NavItem[] }> = [
  {
    labelKey: "nav.group.overview",
    items: [{ to: "/", labelKey: "nav.dashboard", icon: LayoutDashboard }],
  },
  {
    labelKey: "nav.group.pantry",
    items: [
      { to: "/inventory", labelKey: "nav.inventory", icon: Package },
      { to: "/calendar", labelKey: "nav.calendar", icon: Calendar },
      { to: "/movements", labelKey: "nav.movements", icon: History },
      { to: "/shopping-list", labelKey: "nav.shoppingList", icon: ShoppingCart },
      {
        to: "/categories",
        labelKey: "nav.categories",
        icon: Tag,
        allowedRoles: ["owner", "admin"],
      },
    ],
  },
  {
    labelKey: "nav.group.household",
    items: [
      { to: "/notifications", labelKey: "nav.notifications", icon: Bell },
      { to: "/members", labelKey: "nav.members", icon: Users },
      {
        to: "/settings",
        labelKey: "nav.settings",
        icon: Settings,
        allowedRoles: ["owner", "admin"],
      },
    ],
  },
];

export function AppLayout({ children }: { children: ReactNode }) {
  const {
    user,
    households,
    activeHousehold,
    selectHousehold,
    wsStatus,
    lastWsEvent,
    notificationsRevision,
    logout,
  } = useApp();
  const { t, toggleLocale } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    void notificationsRevision;
    if (!activeHousehold) {
      setUnreadCount(0);
      return;
    }
    let cancelled = false;
    apiRequest<DashboardSummaryDTO>(
      `/api/households/${activeHousehold.id}/dashboard`
    )
      .then((res) => {
        if (!cancelled) setUnreadCount(res.data.unreadNotifications);
      })
      .catch(() => {
        // Non-critical badge refresh
      });
    return () => {
      cancelled = true;
    };
  }, [activeHousehold, notificationsRevision]);

  useEffect(() => {
    if (
      !activeHousehold ||
      !lastWsEvent ||
      lastWsEvent.householdId !== activeHousehold.id ||
      !lastWsEvent.event.startsWith("notification.")
    ) {
      return;
    }
    let cancelled = false;
    apiRequest<DashboardSummaryDTO>(
      `/api/households/${activeHousehold.id}/dashboard`
    )
      .then((res) => {
        if (!cancelled) setUnreadCount(res.data.unreadNotifications);
      })
      .catch(() => {
        // Non-critical badge refresh
      });
    return () => {
      cancelled = true;
    };
  }, [activeHousehold, lastWsEvent]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const navContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 border-b border-stone-200 px-4 py-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-white">
          <Home className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-stone-900 leading-tight">HomeStock</div>
          <div className="flex items-center gap-1.5 text-xs text-stone-500">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                wsStatus === "connected"
                  ? "bg-emerald-600"
                  : wsStatus === "connecting"
                    ? "bg-amber-500"
                    : "bg-stone-300"
              }`}
              aria-hidden="true"
            />
            <span>
              {wsStatus === "connected"
                ? t("nav.live")
                : wsStatus === "connecting"
                  ? t("nav.connecting")
                  : t("nav.offline")}
            </span>
          </div>
        </div>
      </div>

      {households.length > 0 && (
        <div className="border-b border-stone-200 px-3 py-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <label
              htmlFor="household-switcher"
              className="block text-xs font-medium text-stone-600"
            >
              {t("nav.household")}
            </label>
            {activeHousehold && (
              <span className="inline-flex items-center rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-700">
                {t(ROLE_LABEL_KEYS[activeHousehold.role])}
              </span>
            )}
          </div>
          <select
            id="household-switcher"
            value={activeHousehold?.id ?? ""}
            onChange={(e) => selectHousehold(e.target.value)}
            className="w-full min-h-[38px] rounded-lg border border-stone-300 bg-surface px-2.5 py-1.5 text-sm font-medium text-stone-800"
          >
            {households.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4" aria-label="Main">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter(
            (item) =>
              !item.allowedRoles ||
              (activeHousehold
                ? item.allowedRoles.includes(activeHousehold.role)
                : false)
          );
          if (visibleItems.length === 0) return null;
          return (
          <div key={group.labelKey} className="space-y-1">
            <p className="px-3 text-xs font-medium text-stone-500">
              {t(group.labelKey)}
            </p>
            {visibleItems.map(({ to, labelKey, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === "/"}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `flex min-h-[38px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-brand-50 text-brand-700"
                      : "text-stone-700 hover:bg-stone-100 hover:text-stone-900"
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="flex-1">{t(labelKey)}</span>
                {to === "/notifications" && unreadCount > 0 && (
                  <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-brand-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white tabular-nums">
                    {unreadCount > 99 ? "99+" : unreadCount}
                    <span className="sr-only"> unread notifications</span>
                  </span>
                )}
              </NavLink>
            ))}
          </div>
          );
        })}
      </nav>

      <div className="border-t border-stone-200 p-3 space-y-1">
        <button
          type="button"
          onClick={toggleLocale}
          className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-stone-700 hover:bg-stone-100 cursor-pointer"
        >
          <Languages className="h-4 w-4 text-stone-500" aria-hidden="true" />
          <span>{t("lang.toggle")}</span>
        </button>
        <NavLink
          to="/profile"
          onClick={() => setMobileOpen(false)}
          className="flex min-h-[38px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-stone-700 hover:bg-stone-100"
        >
          <User className="h-4 w-4 text-stone-500" aria-hidden="true" />
          <span className="truncate font-medium">{user?.name}</span>
        </NavLink>
        <button
          type="button"
          onClick={handleLogout}
          className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-stone-600 hover:bg-danger-bg hover:text-danger-fg cursor-pointer"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          <span>{t("nav.signOut")}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-canvas">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-brand-600 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-stone-200 lg:bg-surface">
        {navContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-stone-950/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside
            aria-label="Mobile navigation"
            className="relative flex w-64 max-w-[82vw] flex-col bg-surface shadow-xl"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-3 rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
            >
              <X className="h-5 w-5" />
            </button>
            {navContent}
          </aside>
        </div>
      )}

      <div className="flex flex-1 flex-col min-w-0">
        {/* Mobile header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-stone-200 bg-surface px-4 py-3 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="truncate px-2 font-semibold text-stone-900">
            {activeHousehold?.name ?? "HomeStock"}
          </span>
          <NavLink
            to="/notifications"
            aria-label={
              unreadCount > 0
                ? `Notifications (${unreadCount} unread)`
                : "Notifications"
            }
            className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100"
          >
            <Bell className="h-5 w-5" />
            {unreadCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-brand-600 ring-2 ring-surface"
              />
            )}
          </NavLink>
        </header>

        <main
          id="main-content"
          className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
