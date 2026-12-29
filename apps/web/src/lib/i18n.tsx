import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type Locale = "en" | "th";

const STORAGE_KEY = "homestock.lang";

const MESSAGES = {
  en: {
    "nav.group.overview": "Overview",
    "nav.group.pantry": "Pantry",
    "nav.group.household": "Household",
    "nav.dashboard": "Dashboard",
    "nav.inventory": "Inventory",
    "nav.calendar": "Calendar",
    "nav.movements": "History",
    "nav.shoppingList": "Shopping list",
    "nav.categories": "Categories",
    "nav.notifications": "Notifications",
    "nav.members": "Members",
    "nav.settings": "Settings",
    "nav.household": "Household",
    "nav.signOut": "Sign out",
    "nav.live": "Live",
    "nav.connecting": "Connecting",
    "nav.offline": "Offline",
    "role.owner": "Owner",
    "role.admin": "Admin",
    "role.member": "Member",
    "dashboard.title": "Dashboard",
    "dashboard.addItem": "Add item",
    "dashboard.shoppingList": "Shopping list",
    "dashboard.manageMembers": "Manage members",
    "dashboard.restock": "Restock low/expired",
    "dashboard.totalItems": "Total items",
    "dashboard.expiringSoon": "Expiring soon",
    "dashboard.expired": "Expired",
    "dashboard.lowStock": "Low stock",
    "dashboard.shoppingPending": "Shopping pending",
    "dashboard.totalStockValue": "Total active stock value",
    "dashboard.expiredWasteValue": "Expired waste value",
    "dashboard.needsAttention": "Needs attention in your pantry",
    "dashboard.reviewItems": "Review items",
    "dashboard.recentActivity": "Recent activity",
    "dashboard.viewHistory": "View full history",
    "dashboard.trendsTitle": "Monthly value & waste trend (6 months)",
    "dashboard.addedValue": "Added stock value",
    "dashboard.wasteValue": "Expired waste value",
    "inventory.title": "Inventory",
    "inventory.subtitle": "Track quantities, storage locations, and upcoming expiration dates.",
    "inventory.scanBarcode": "Scan barcode",
    "inventory.exportCsv": "Export CSV",
    "inventory.printPdf": "Print / PDF",
    "inventory.addItem": "Add item",
    "inventory.restock": "Restock low/expired",
    "shopping.title": "Shopping List",
    "shopping.subtitle": "Keep track of items to buy for your household.",
    "shopping.restock": "Restock low/expired",
    "shopping.tab.all": "All",
    "shopping.tab.pending": "Pending",
    "shopping.tab.purchased": "Purchased",
    "notifications.title": "Notifications",
    "notifications.subtitle": "Stay informed about expiring items and low stock.",
    "notifications.markAllRead": "Mark all read",
    "notifications.preferences": "Alert Preferences",
    "notifications.workerStatus": "Notification worker status",
    "categories.title": "Categories",
    "categories.subtitle": "Organize your household inventory by category.",
    "members.title": "Members",
    "members.invitations": "Invitations",
    "members.auditLogs": "Audit Logs",
    "settings.title": "Household Settings",
    "auth.signIn": "Sign in",
    "auth.createAccount": "Create account",
    "auth.forgotPassword": "Forgot password?",
    "auth.resetPassword": "Reset password",
    "common.previous": "Previous",
    "common.next": "Next",
    "common.revoke": "Revoke",
    "common.accessDenied": "Access denied",
    "common.backToDashboard": "Back to dashboard",
    "lang.toggle": "ภาษาไทย",
  },
  th: {
    "nav.group.overview": "ภาพรวม",
    "nav.group.pantry": "คลังของใช้",
    "nav.group.household": "ครัวเรือน",
    "nav.dashboard": "แดชบอร์ด",
    "nav.inventory": "รายการสต็อก",
    "nav.calendar": "ปฏิทินวันหมดอายุ",
    "nav.movements": "ประวัติความเคลื่อนไหว",
    "nav.shoppingList": "รายการซื้อของ",
    "nav.categories": "หมวดหมู่",
    "nav.notifications": "การแจ้งเตือน",
    "nav.members": "สมาชิก",
    "nav.settings": "ตั้งค่า",
    "nav.household": "ครัวเรือน",
    "nav.signOut": "ออกจากระบบ",
    "nav.live": "ออนไลน์",
    "nav.connecting": "กำลังเชื่อมต่อ",
    "nav.offline": "ออฟไลน์",
    "role.owner": "เจ้าของ",
    "role.admin": "ผู้ดูแล",
    "role.member": "สมาชิก",
    "dashboard.title": "แดชบอร์ด",
    "dashboard.addItem": "เพิ่มสินค้า",
    "dashboard.shoppingList": "รายการซื้อของ",
    "dashboard.manageMembers": "จัดการสมาชิก",
    "dashboard.restock": "เติมของใกล้หมด/หมดอายุ",
    "dashboard.totalItems": "สินค้าทั้งหมด",
    "dashboard.expiringSoon": "ใกล้หมดอายุ",
    "dashboard.expired": "หมดอายุแล้ว",
    "dashboard.lowStock": "ของใกล้หมด",
    "dashboard.shoppingPending": "รอซื้อ",
    "dashboard.totalStockValue": "มูลค่าสต็อกคงเหลือ",
    "dashboard.expiredWasteValue": "มูลค่าของหมดอายุทิ้ง",
    "dashboard.needsAttention": "รายการที่ต้องดูแลในคลังของคุณ",
    "dashboard.reviewItems": "ตรวจสอบรายการ",
    "dashboard.recentActivity": "ความเคลื่อนไหวล่าสุด",
    "dashboard.viewHistory": "ดูประวัติทั้งหมด",
    "dashboard.trendsTitle": "แนวโน้มมูลค่าสต็อกและของเสียทิ้ง (6 เดือน)",
    "dashboard.addedValue": "มูลค่าเติมสต็อก",
    "dashboard.wasteValue": "มูลค่าของหมดอายุทิ้ง",
    "inventory.title": "รายการสต็อก",
    "inventory.subtitle": "ติดตามจำนวน ตำแหน่งจัดเก็บ และวันหมดอายุของสินค้า",
    "inventory.scanBarcode": "สแกนบาร์โค้ด",
    "inventory.exportCsv": "ส่งออก CSV",
    "inventory.printPdf": "พิมพ์ / PDF",
    "inventory.addItem": "เพิ่มสินค้า",
    "inventory.restock": "เติมของใกล้หมด/หมดอายุ",
    "shopping.title": "รายการซื้อของ",
    "shopping.subtitle": "จดรายการของที่ต้องซื้อสำหรับครัวเรือนของคุณ",
    "shopping.restock": "เติมของใกล้หมด/หมดอายุ",
    "shopping.tab.all": "ทั้งหมด",
    "shopping.tab.pending": "รอซื้อ",
    "shopping.tab.purchased": "ซื้อแล้ว",
    "notifications.title": "การแจ้งเตือน",
    "notifications.subtitle": "รับแจ้งเตือนเมื่อสินค้าใกล้หมดอายุหรือของใกล้หมด",
    "notifications.markAllRead": "อ่านทั้งหมด",
    "notifications.preferences": "ตั้งค่าการแจ้งเตือน",
    "notifications.workerStatus": "สถานะตัวส่งแจ้งเตือน (Worker)",
    "categories.title": "หมวดหมู่",
    "categories.subtitle": "จัดระเบียบสินค้าในคลังตามหมวดหมู่",
    "members.title": "สมาชิก",
    "members.invitations": "คำเชิญ",
    "members.auditLogs": "ประวัติการทำงาน (Audit Logs)",
    "settings.title": "ตั้งค่าครัวเรือน",
    "auth.signIn": "เข้าสู่ระบบ",
    "auth.createAccount": "สร้างบัญชี",
    "auth.forgotPassword": "ลืมรหัสผ่าน?",
    "auth.resetPassword": "รีเซ็ตรหัสผ่าน",
    "common.previous": "ก่อนหน้า",
    "common.next": "ถัดไป",
    "common.revoke": "ยกเลิก",
    "common.accessDenied": "ไม่มีสิทธิ์เข้าถึง",
    "common.backToDashboard": "กลับหน้าแดชบอร์ด",
    "lang.toggle": "English",
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)["en"];

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  t: (key: MessageKey) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "en",
  setLocale: () => {},
  toggleLocale: () => {},
  t: (key) => MESSAGES.en[key],
});

function getInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "th" || saved === "en") return saved;
  } catch {
    // Ignore storage access errors
  }
  return "en";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(getInitialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === "en" ? "th" : "en");
  }, [locale, setLocale]);

  const t = useCallback(
    (key: MessageKey) => MESSAGES[locale][key] ?? MESSAGES.en[key],
    [locale]
  );

  const value = useMemo(
    () => ({ locale, setLocale, toggleLocale, t }),
    [locale, setLocale, toggleLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
