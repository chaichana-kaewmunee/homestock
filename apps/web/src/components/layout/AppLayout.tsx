import { useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  Bell,
  Calendar,
  History,
  Home,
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
import { useApp } from "../../lib/context";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/inventory", label: "Inventory", icon: Package },
  { to: "/calendar", label: "Calendar", icon: Calendar },
  { to: "/movements", label: "History", icon: History },
  { to: "/shopping-list", label: "Shopping List", icon: ShoppingCart },
  { to: "/categories", label: "Categories", icon: Tag },
  { to: "/notifications", label: "Notifications", icon: Bell },
  { to: "/members", label: "Members", icon: Users },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function AppLayout({ children }: { children: ReactNode }) {
  const {
    user,
    households,
    activeHousehold,
    selectHousehold,
    wsStatus,
    logout,
  } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const navContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 border-b border-stone-200 px-4 py-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-700 text-white">
          <Home className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-stone-900 leading-tight">HomeStock</div>
          <div className="flex items-center gap-1.5 text-xs text-stone-500">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                wsStatus === "connected"
                  ? "bg-emerald-500"
                  : wsStatus === "connecting"
                    ? "bg-amber-400"
                    : "bg-stone-300"
              }`}
              aria-hidden="true"
            />
            <span>
              {wsStatus === "connected"
                ? "Live"
                : wsStatus === "connecting"
                  ? "Connecting"
                  : "Offline"}
            </span>
          </div>
        </div>
      </div>

      {households.length > 0 && (
        <div className="border-b border-stone-200 px-3 py-3">
          <label
            htmlFor="household-switcher"
            className="mb-1 block text-xs font-medium text-stone-500"
          >
            Household
          </label>
          <select
            id="household-switcher"
            value={activeHousehold?.id ?? ""}
            onChange={(e) => selectHousehold(e.target.value)}
            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-medium text-stone-800"
          >
            {households.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <nav className="flex-1 space-y-1 overflow-y-auto px-2 py-3" aria-label="Main">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === "/"}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? "bg-emerald-50 text-emerald-800"
                  : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-stone-200 p-3 space-y-1">
        <NavLink
          to="/profile"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-stone-700 hover:bg-stone-100"
        >
          <User className="h-4 w-4 text-stone-500" aria-hidden="true" />
          <span className="truncate font-medium">{user?.name}</span>
        </NavLink>
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-stone-600 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-stone-50">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-stone-200 lg:bg-white">
        {navContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative flex w-64 max-w-[80vw] flex-col bg-white shadow-xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-3 rounded-md p-1 text-stone-500 hover:bg-stone-100"
            >
              <X className="h-5 w-5" />
            </button>
            {navContent}
          </aside>
        </div>
      )}

      <div className="flex flex-1 flex-col min-w-0">
        {/* Mobile header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            className="rounded-lg p-1.5 text-stone-700 hover:bg-stone-100"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-semibold text-stone-900">
            {activeHousehold?.name ?? "HomeStock"}
          </span>
          <NavLink
            to="/notifications"
            aria-label="Notifications"
            className="rounded-lg p-1.5 text-stone-700 hover:bg-stone-100"
          >
            <Bell className="h-5 w-5" />
          </NavLink>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
