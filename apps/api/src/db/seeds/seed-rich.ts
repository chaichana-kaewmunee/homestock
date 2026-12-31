import { and, eq, inArray, notInArray } from "drizzle-orm";
import { getLocalDateString, roundQuantity } from "@homestock/shared";
import { generateOpaqueToken, sha256Hex } from "../../security/crypto";
import { buildNotificationIdempotencyKey } from "../../workers/notification-worker";
import { closeDatabase, db } from "../client";
import { sanitizeErrorMessage } from "../../lib/errors";
import { assertSafeSeedEnvironment, resolveSeedPassword } from "./guard";
import {
  auditLogs,
  categories,
  householdMembers,
  households,
  inventoryItems,
  inventoryMovements,
  invitations,
  notificationJobs,
  notificationPreferences,
  notificationReads,
  notifications,
  passwordResetTokens,
  shoppingListItems,
  users,
} from "../schema/index";

/**
 * Rich, realistic, deterministic & safely resettable mock data generator for UI/UX,
 * pagination, search, filter, sort, calendar, dashboard, RBAC, and edge-case testing.
 *
 * SAFETY:
 * - Fail-closed guard: runs ONLY in NODE_ENV=development|test against local DBs (SA-02).
 * - Uses SEED_DEMO_PASSWORD env var or ephemeral CSPRNG password (never hardcoded).
 * - Pass `--reset` to safely remove ONLY seed-owned households/users inside a single
 *   transaction after verifying no unrelated households are linked (SA-08).
 * - Schema supports `unit_price` and `barcode` (added in migration 0006); this seed
 *   focuses on varied quantities, dates, thresholds, milestones, locations, and roles.
 */

const SEED_USER_EMAILS = [
  "demo@homestock.local",
  "mock-admin@homestock.local",
  "mock-member1@homestock.local",
  "mock-member2@homestock.local",
  "mock-solo@homestock.local",
  "mock-inactive@homestock.local",
] as const;

const SEED_HOUSEHOLD_NAMES = [
  "Bangkok Family Home",
  "Chiang Mai Condo",
  "Empty Starter Flat",
] as const;

const shouldReset = process.argv.includes("--reset");

function addDaysDateOnly(days: number): string {
  return getLocalDateString("Asia/Bangkok", new Date(Date.now() + days * 86_400_000));
}

function addDaysTimestamp(days: number, hoursOffset = 0): Date {
  return new Date(Date.now() + days * 86_400_000 + hoursOffset * 3_600_000);
}

function fmtQty(n: number): string {
  return roundQuantity(n).toFixed(3);
}

interface CatalogSeedItem {
  name: string;
  cat: string | null;
  location: string;
  unit: string;
  qty: number;
  threshold: number;
  purchaseOffset: number | null;
  expiryOffset: number | null;
  notes?: string | null;
  archivedDaysAgo?: number;
}

const HH1_CATEGORIES = [
  { name: "Dairy & Eggs", color: "#0ea5e9", icon: "droplets" },
  { name: "Produce", color: "#10b981", icon: "apple" },
  { name: "Pantry & Grains", color: "#f59e0b", icon: "package" },
  { name: "Frozen Foods", color: "#3b82f6", icon: "box" },
  { name: "Beverages", color: "#8b5cf6", icon: "coffee" },
  { name: "Meat & Seafood", color: "#ef4444", icon: "utensils" },
  { name: "Snacks & Bakery", color: "#f97316", icon: "shopping-bag" },
  { name: "Condiments & Oils", color: "#84cc16", icon: "droplets" },
  { name: "Household Cleaning", color: "#14b8a6", icon: "sparkles" },
  { name: "Medicine & First Aid", color: "#ec4899", icon: "pill" },
] as const;

const HH2_CATEGORIES = [
  { name: "Fresh Produce", color: "#10b981", icon: "apple" },
  { name: "Dry Goods", color: "#f59e0b", icon: "package" },
  { name: "Drinks", color: "#6366f1", icon: "coffee" },
  { name: "Cleaning", color: "#14b8a6", icon: "sparkles" },
  { name: "Personal Care", color: "#ec4899", icon: "pill" },
] as const;

function buildBangkokCatalog(): CatalogSeedItem[] {
  const base: CatalogSeedItem[] = [
    // --- Edge cases: Expired (-30d to -1d) ---
    { name: "Baby Spinach", cat: "Produce", location: "Fridge", unit: "packs", qty: 2, threshold: 1, purchaseOffset: -10, expiryOffset: -1, notes: "Check leaves before discarding" },
    { name: "Fresh Pasteurized Milk 2L", cat: "Dairy & Eggs", location: "Fridge", unit: "bottles", qty: 0.5, threshold: 1, purchaseOffset: -14, expiryOffset: -2, notes: "Half bottle remaining" },
    { name: "Greek Yogurt Plain", cat: "Dairy & Eggs", location: "Fridge", unit: "cups", qty: 1, threshold: 2, purchaseOffset: -20, expiryOffset: -4 },
    { name: "Fresh Salmon Fillet", cat: "Meat & Seafood", location: "Fridge", unit: "kg", qty: 0.35, threshold: 0.5, purchaseOffset: -8, expiryOffset: -1, notes: "Opened yesterday" },
    { name: "Whole Wheat Sourdough Bread", cat: "Snacks & Bakery", location: "Countertop", unit: "loaves", qty: 1, threshold: 1, purchaseOffset: -9, expiryOffset: -3 },
    { name: "Bean Sprouts (ถั่วงอก)", cat: "Produce", location: "Fridge", unit: "bags", qty: 1, threshold: 1, purchaseOffset: -6, expiryOffset: -2 },
    { name: "Minced Pork (หมูสับ)", cat: "Meat & Seafood", location: "Fridge", unit: "kg", qty: 0.25, threshold: 0.5, purchaseOffset: -7, expiryOffset: -5 },
    { name: "Cold-Pressed Orange Juice", cat: "Beverages", location: "Fridge", unit: "L", qty: 0.75, threshold: 1, purchaseOffset: -12, expiryOffset: -6 },
    { name: "Whipped Cream Spray", cat: "Dairy & Eggs", location: "Fridge", unit: "cans", qty: 1, threshold: 1, purchaseOffset: -45, expiryOffset: -10 },
    { name: "Organic Tofu Firm", cat: "Produce", location: "Fridge", unit: "packs", qty: 0, threshold: 2, purchaseOffset: -15, expiryOffset: -7, notes: "Zero stock edge case" },
    { name: "Sliced Strawberries", cat: "Produce", location: "Fridge", unit: "boxes", qty: 1, threshold: 1, purchaseOffset: -10, expiryOffset: -3 },
    { name: "Fresh Basil Bunch (โหระพา)", cat: "Produce", location: "Fridge", unit: "bunches", qty: 1, threshold: 1, purchaseOffset: -9, expiryOffset: -4 },
    { name: "Tuna Salad Sandwich Pack", cat: "Snacks & Bakery", location: "Fridge", unit: "packs", qty: 1, threshold: 1, purchaseOffset: -5, expiryOffset: -1 },
    { name: "Sashimi Grade Scallops", cat: "Meat & Seafood", location: "Fridge", unit: "g", qty: 200, threshold: 300, purchaseOffset: -12, expiryOffset: -8 },
    { name: "Homemade Kimchi Jar", cat: "Condiments & Oils", location: "Fridge", unit: "jars", qty: 0.4, threshold: 0.5, purchaseOffset: -60, expiryOffset: -14 },

    // --- Expiring Soon Milestones (0d, +1d, +2d, +3d, +5d, +7d) ---
    { name: "Fresh Milk (Today)", cat: "Dairy & Eggs", location: "Fridge", unit: "L", qty: 1, threshold: 1, purchaseOffset: -7, expiryOffset: 0, notes: "Expires today boundary test" },
    { name: "2% Low-Fat Milk", cat: "Dairy & Eggs", location: "Fridge", unit: "cartons", qty: 1, threshold: 2, purchaseOffset: -6, expiryOffset: 1, notes: "ILIKE % wildcard test" },
    { name: "No_Sugar Cola Zero", cat: "Beverages", location: "Fridge", unit: "cans", qty: 3, threshold: 6, purchaseOffset: -10, expiryOffset: 1, notes: "ILIKE _ wildcard test" },
    { name: "Chicken Breast Fillets", cat: "Meat & Seafood", location: "Fridge", unit: "kg", qty: 0.8, threshold: 1, purchaseOffset: -3, expiryOffset: 2 },
    { name: "Free-Range Eggs (10 pack)", cat: "Dairy & Eggs", location: "Fridge", unit: "packs", qty: 1, threshold: 1, purchaseOffset: -10, expiryOffset: 3 },
    { name: "Coriander / Cilantro (ผักชี)", cat: "Produce", location: "Fridge", unit: "bunches", qty: 2, threshold: 1, purchaseOffset: -2, expiryOffset: 2 },
    { name: "Ripe Avocados", cat: "Produce", location: "Countertop", unit: "pcs", qty: 3, threshold: 2, purchaseOffset: -3, expiryOffset: 3 },
    { name: "Blueberries Fresh", cat: "Produce", location: "Fridge", unit: "boxes", qty: 1, threshold: 1, purchaseOffset: -4, expiryOffset: 4 },
    { name: "Cheddar Cheese Block", cat: "Dairy & Eggs", location: "Fridge", unit: "g", qty: 250, threshold: 200, purchaseOffset: -12, expiryOffset: 5 },
    { name: "Unsweetened Almond Milk", cat: "Beverages", location: "Fridge", unit: "cartons", qty: 2, threshold: 2, purchaseOffset: -8, expiryOffset: 6 },
    { name: "Sliced Turkey Breast", cat: "Meat & Seafood", location: "Fridge", unit: "packs", qty: 1, threshold: 2, purchaseOffset: -5, expiryOffset: 7, notes: "Exactly 7d expiringSoonDays milestone" },
    { name: "Fresh Lime (มะนาว)", cat: "Produce", location: "Fridge", unit: "pcs", qty: 5, threshold: 4, purchaseOffset: -4, expiryOffset: 5 },
    { name: "Croissants Butter (4 pcs)", cat: "Snacks & Bakery", location: "Countertop", unit: "boxes", qty: 1, threshold: 1, purchaseOffset: -2, expiryOffset: 1 },
    { name: "Mozzarella Shredded", cat: "Dairy & Eggs", location: "Fridge", unit: "packs", qty: 1, threshold: 1, purchaseOffset: -14, expiryOffset: 7 },
    { name: "Tiger Prawns Fresh", cat: "Meat & Seafood", location: "Fridge", unit: "kg", qty: 0.5, threshold: 0.5, purchaseOffset: -1, expiryOffset: 0 },
    { name: "Green Tea Bottle Matcha", cat: "Beverages", location: "Fridge", unit: "bottles", qty: 2, threshold: 3, purchaseOffset: -5, expiryOffset: 3 },
    { name: "Soy Milk Original", cat: "Beverages", location: "Fridge", unit: "bottles", qty: 1, threshold: 2, purchaseOffset: -4, expiryOffset: 2 },
    { name: "White Mushrooms", cat: "Produce", location: "Fridge", unit: "packs", qty: 1, threshold: 1, purchaseOffset: -3, expiryOffset: 4 },
    { name: "Banana Cavendish", cat: "Produce", location: "Countertop", unit: "bunches", qty: 1, threshold: 1, purchaseOffset: -2, expiryOffset: 3 },
    { name: "Cream Cheese Spread", cat: "Dairy & Eggs", location: "Fridge", unit: "tubs", qty: 0.25, threshold: 1, purchaseOffset: -11, expiryOffset: 6 },

    // --- Special Text / Edge Cases ---
    { name: "Chef's Extra Virgin Olive Oil (Cold Pressed, First Harvest, Single Estate Italy 1L)", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "bottles", qty: 1.25, threshold: 0.5, purchaseOffset: -20, expiryOffset: 240, notes: "Long name truncation & apostrophe UI test" },
    { name: "ข้าวหอมมะลิ 100% ตราฉัตร (Jasmine Rice)", cat: "Pantry & Grains", location: "Pantry", unit: "kg", qty: 12.5, threshold: 5, purchaseOffset: -15, expiryOffset: 300 },
    { name: "น้ำดื่มสิงห์ 600ml (Drinking Water)", cat: "Beverages", location: "Balcony Storage", unit: "bottles", qty: 24, threshold: 12, purchaseOffset: -7, expiryOffset: 365 },
    { name: "กะทิอร่อยดี (Coconut Milk)", cat: "Condiments & Oils", location: "Pantry", unit: "cartons", qty: 4, threshold: 2, purchaseOffset: -30, expiryOffset: 180 },
    { name: "ซอสปรุงรสฝาเขียว (Seasoning Sauce)", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "bottles", qty: 0.625, threshold: 0.5, purchaseOffset: -40, expiryOffset: 210 },
    { name: "Unlabeled Glass Jar", cat: null, location: "Pantry", unit: "jars", qty: 1, threshold: 0, purchaseOffset: -5, expiryOffset: null, notes: "Uncategorized & no expiry & threshold disabled" },
    { name: "Misc Spare Batteries Pack", cat: null, location: "Garage Rack", unit: "packs", qty: 2, threshold: 1, purchaseOffset: null, expiryOffset: null, notes: "Null purchaseDate & null expiryDate" },
    { name: "Zero Stock Baking Soda", cat: "Pantry & Grains", location: "Pantry", unit: "boxes", qty: 0, threshold: 1, purchaseOffset: -90, expiryOffset: 120, notes: "Depleted active item" },
    { name: "Tiny Spice Saffron", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "g", qty: 0.125, threshold: 0.25, purchaseOffset: -30, expiryOffset: 500, notes: "Sub-unit decimal precision test" },

    // --- No Expiry Items (Household, Tools, Cleaning) ---
    { name: "Dishwashing Liquid Lemon", cat: "Household Cleaning", location: "Kitchen Cabinet", unit: "bottles", qty: 2, threshold: 1, purchaseOffset: -20, expiryOffset: null },
    { name: "Laundry Detergent Pods", cat: "Household Cleaning", location: "Laundry Room", unit: "packs", qty: 1, threshold: 2, purchaseOffset: -18, expiryOffset: null },
    { name: "Fabric Softener Floral", cat: "Household Cleaning", location: "Laundry Room", unit: "bottles", qty: 1.5, threshold: 1, purchaseOffset: -25, expiryOffset: null },
    { name: "Floor Cleaner Pine", cat: "Household Cleaning", location: "Laundry Room", unit: "bottles", qty: 1, threshold: 1, purchaseOffset: -35, expiryOffset: null },
    { name: "Glass Cleaner Spray", cat: "Household Cleaning", location: "Laundry Room", unit: "bottles", qty: 0.75, threshold: 0.5, purchaseOffset: -60, expiryOffset: null },
    { name: "Toilet Paper (24 Rolls)", cat: "Household Cleaning", location: "Bathroom Shelf", unit: "rolls", qty: 14, threshold: 6, purchaseOffset: -14, expiryOffset: null },
    { name: "Kitchen Paper Towels", cat: "Household Cleaning", location: "Kitchen Cabinet", unit: "rolls", qty: 4, threshold: 2, purchaseOffset: -10, expiryOffset: null },
    { name: "Heavy-Duty Trash Bags (L)", cat: "Household Cleaning", location: "Kitchen Cabinet", unit: "rolls", qty: 3, threshold: 1, purchaseOffset: -16, expiryOffset: null },
    { name: "Microfiber Cleaning Cloths", cat: "Household Cleaning", location: "Laundry Room", unit: "pcs", qty: 8, threshold: 4, purchaseOffset: -50, expiryOffset: null },
    { name: "Scrubbing Sponges", cat: "Household Cleaning", location: "Kitchen Cabinet", unit: "pcs", qty: 2, threshold: 3, purchaseOffset: -22, expiryOffset: null },
    { name: "Aluminium Foil Roll", cat: "Household Cleaning", location: "Kitchen Cabinet", unit: "rolls", qty: 1, threshold: 1, purchaseOffset: -40, expiryOffset: null },
    { name: "Cling Wrap 30m", cat: "Household Cleaning", location: "Kitchen Cabinet", unit: "rolls", qty: 1, threshold: 1, purchaseOffset: -45, expiryOffset: null },
    { name: "Stainless Steel Scourer", cat: "Household Cleaning", location: "Kitchen Cabinet", unit: "pcs", qty: 3, threshold: 1, purchaseOffset: -30, expiryOffset: null },
    { name: "Digital Thermometer", cat: "Medicine & First Aid", location: "Medicine Box", unit: "pcs", qty: 1, threshold: 0, purchaseOffset: -180, expiryOffset: null },
    { name: "Adhesive Bandages Assorted", cat: "Medicine & First Aid", location: "Medicine Box", unit: "boxes", qty: 2, threshold: 1, purchaseOffset: -60, expiryOffset: null },
    { name: "Elastic Compression Wrap", cat: "Medicine & First Aid", location: "Medicine Box", unit: "rolls", qty: 1, threshold: 1, purchaseOffset: -90, expiryOffset: null },

    // --- Archived Items (soft delete / restore testing) ---
    { name: "Holiday Eggnog (Archived)", cat: "Dairy & Eggs", location: "Fridge", unit: "cartons", qty: 0, threshold: 1, purchaseOffset: -120, expiryOffset: -90, archivedDaysAgo: 45 },
    { name: "Old Sunblock SPF50", cat: "Medicine & First Aid", location: "Bathroom Shelf", unit: "tubes", qty: 0.2, threshold: 1, purchaseOffset: -400, expiryOffset: -30, archivedDaysAgo: 20 },
    { name: "Seasonal Pumpkin Spice Syrup", cat: "Beverages", location: "Pantry", unit: "bottles", qty: 0, threshold: 0, purchaseOffset: -150, expiryOffset: -10, archivedDaysAgo: 12 },
    { name: "Expired Antihistamine Pack", cat: "Medicine & First Aid", location: "Medicine Box", unit: "packs", qty: 0, threshold: 1, purchaseOffset: -365, expiryOffset: -60, archivedDaysAgo: 35 },
    { name: "Leftover BBQ Charcoal", cat: null, location: "Balcony Storage", unit: "bags", qty: 0, threshold: 0, purchaseOffset: -100, expiryOffset: null, archivedDaysAgo: 18 },
    { name: "Summer Watermelon Jam", cat: "Condiments & Oils", location: "Fridge", unit: "jars", qty: 0, threshold: 1, purchaseOffset: -90, expiryOffset: -5, archivedDaysAgo: 8 },
    { name: "Finished Matcha Powder Tin", cat: "Beverages", location: "Pantry", unit: "tins", qty: 0, threshold: 1, purchaseOffset: -80, expiryOffset: 60, archivedDaysAgo: 5 },
    { name: "Old Instant Noodles Case", cat: "Pantry & Grains", location: "Pantry", unit: "boxes", qty: 0, threshold: 1, purchaseOffset: -110, expiryOffset: -2, archivedDaysAgo: 3 },
    { name: "Discontinued Oat Cookies", cat: "Snacks & Bakery", location: "Pantry", unit: "packs", qty: 0, threshold: 1, purchaseOffset: -70, expiryOffset: 15, archivedDaysAgo: 14 },
    { name: "Empty Dishwasher Salt", cat: "Household Cleaning", location: "Kitchen Cabinet", unit: "boxes", qty: 0, threshold: 1, purchaseOffset: -130, expiryOffset: null, archivedDaysAgo: 28 },
    { name: "Empty Protein Tub Vanilla", cat: "Pantry & Grains", location: "Pantry", unit: "tubs", qty: 0, threshold: 1, purchaseOffset: -95, expiryOffset: 120, archivedDaysAgo: 7 },
    { name: "Old Frozen Edamame", cat: "Frozen Foods", location: "Freezer", unit: "bags", qty: 0, threshold: 1, purchaseOffset: -160, expiryOffset: -15, archivedDaysAgo: 16 },
    { name: "Empty Honey Bear Jar", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "jars", qty: 0, threshold: 1, purchaseOffset: -200, expiryOffset: 300, archivedDaysAgo: 30 },
    { name: "Old Baby Wipes Travel Pack", cat: "Household Cleaning", location: "Bathroom Shelf", unit: "packs", qty: 0, threshold: 2, purchaseOffset: -85, expiryOffset: null, archivedDaysAgo: 2 },
    { name: "Empty Cough Syrup Bottle", cat: "Medicine & First Aid", location: "Medicine Box", unit: "bottles", qty: 0, threshold: 1, purchaseOffset: -240, expiryOffset: -20, archivedDaysAgo: 60 },
  ];

  // Add ~90 varied normal-status items across categories, locations, units, and future expiry dates
  const normalTemplates: Array<{
    name: string;
    cat: string;
    location: string;
    unit: string;
    qty: number;
    threshold: number;
    expiry: number;
  }> = [
    { name: "Spaghetti Pasta No.5", cat: "Pantry & Grains", location: "Pantry", unit: "packs", qty: 4, threshold: 2, expiry: 240 },
    { name: "Penne Rigate", cat: "Pantry & Grains", location: "Pantry", unit: "packs", qty: 3, threshold: 1, expiry: 210 },
    { name: "Rolled Oats", cat: "Pantry & Grains", location: "Pantry", unit: "kg", qty: 1.5, threshold: 0.5, expiry: 160 },
    { name: "All-Purpose Flour", cat: "Pantry & Grains", location: "Pantry", unit: "kg", qty: 2, threshold: 1, expiry: 190 },
    { name: "Granulated White Sugar", cat: "Pantry & Grains", location: "Pantry", unit: "kg", qty: 1, threshold: 0.5, expiry: 540 },
    { name: "Brown Cane Sugar", cat: "Pantry & Grains", location: "Pantry", unit: "kg", qty: 0.75, threshold: 0.5, expiry: 420 },
    { name: "Sea Salt Fine", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "g", qty: 500, threshold: 200, expiry: 720 },
    { name: "Black Peppercorns", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "g", qty: 120, threshold: 50, expiry: 480 },
    { name: "Canned Chopped Tomatoes", cat: "Pantry & Grains", location: "Pantry", unit: "cans", qty: 6, threshold: 3, expiry: 360 },
    { name: "Canned Chickpeas", cat: "Pantry & Grains", location: "Pantry", unit: "cans", qty: 4, threshold: 2, expiry: 400 },
    { name: "Canned Black Beans", cat: "Pantry & Grains", location: "Pantry", unit: "cans", qty: 3, threshold: 2, expiry: 380 },
    { name: "Canned Sweet Corn", cat: "Pantry & Grains", location: "Pantry", unit: "cans", qty: 5, threshold: 2, expiry: 310 },
    { name: "Canned Tuna in Spring Water", cat: "Meat & Seafood", location: "Pantry", unit: "cans", qty: 8, threshold: 4, expiry: 450 },
    { name: "Red Lentils Dried", cat: "Pantry & Grains", location: "Pantry", unit: "kg", qty: 1, threshold: 0.5, expiry: 300 },
    { name: "Quinoa White", cat: "Pantry & Grains", location: "Pantry", unit: "g", qty: 750, threshold: 250, expiry: 270 },
    { name: "Chia Seeds", cat: "Pantry & Grains", location: "Pantry", unit: "g", qty: 400, threshold: 100, expiry: 220 },
    { name: "Peanut Butter Creamy", cat: "Snacks & Bakery", location: "Pantry", unit: "jars", qty: 2, threshold: 1, expiry: 180 },
    { name: "Raw Wildflower Honey", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "jars", qty: 1, threshold: 1, expiry: 600 },
    { name: "Soy Sauce Light", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "bottles", qty: 1, threshold: 1, expiry: 290 },
    { name: "Fish Sauce Tiparos", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "bottles", qty: 1, threshold: 1, expiry: 330 },
    { name: "Oyster Sauce", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "bottles", qty: 1, threshold: 1, expiry: 250 },
    { name: "Sesame Oil Toasted", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "bottles", qty: 0.5, threshold: 0.25, expiry: 200 },
    { name: "Rice Vinegar", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "bottles", qty: 1, threshold: 1, expiry: 365 },
    { name: "Balsamic Vinegar", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "bottles", qty: 1, threshold: 0.5, expiry: 520 },
    { name: "Apple Cider Vinegar", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "bottles", qty: 0.8, threshold: 0.5, expiry: 440 },
    { name: "Sriracha Hot Sauce", cat: "Condiments & Oils", location: "Fridge", unit: "bottles", qty: 1, threshold: 1, expiry: 150 },
    { name: "Tomato Ketchup", cat: "Condiments & Oils", location: "Fridge", unit: "bottles", qty: 1, threshold: 1, expiry: 130 },
    { name: "Mayonnaise Japanese", cat: "Condiments & Oils", location: "Fridge", unit: "bottles", qty: 1, threshold: 1, expiry: 95 },
    { name: "Dijon Mustard", cat: "Condiments & Oils", location: "Fridge", unit: "jars", qty: 1, threshold: 1, expiry: 170 },
    { name: "Red Curry Paste", cat: "Condiments & Oils", location: "Fridge", unit: "tubs", qty: 1, threshold: 1, expiry: 140 },
    { name: "Green Curry Paste", cat: "Condiments & Oils", location: "Fridge", unit: "tubs", qty: 1, threshold: 1, expiry: 145 },
    { name: "Chicken Stock Cubes", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "boxes", qty: 2, threshold: 1, expiry: 260 },
    { name: "Vegetable Broth Carton", cat: "Pantry & Grains", location: "Pantry", unit: "cartons", qty: 3, threshold: 1, expiry: 110 },
    { name: "Sunflower Cooking Oil", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "L", qty: 2, threshold: 1, expiry: 300 },
    { name: "Canola Oil 1L", cat: "Condiments & Oils", location: "Kitchen Cabinet", unit: "L", qty: 1.5, threshold: 1, expiry: 280 },
    { name: "Frozen Dumplings Pork", cat: "Frozen Foods", location: "Freezer", unit: "packs", qty: 3, threshold: 1, expiry: 120 },
    { name: "Frozen Mixed Vegetables", cat: "Frozen Foods", location: "Freezer", unit: "bags", qty: 2, threshold: 1, expiry: 180 },
    { name: "Frozen Edamame Pods", cat: "Frozen Foods", location: "Freezer", unit: "bags", qty: 2, threshold: 1, expiry: 210 },
    { name: "Frozen Broccoli Florets", cat: "Frozen Foods", location: "Freezer", unit: "bags", qty: 1, threshold: 1, expiry: 165 },
    { name: "Frozen Berries Blend", cat: "Frozen Foods", location: "Freezer", unit: "bags", qty: 2, threshold: 1, expiry: 230 },
    { name: "Frozen French Fries", cat: "Frozen Foods", location: "Freezer", unit: "bags", qty: 1, threshold: 1, expiry: 195 },
    { name: "Frozen Pizza Margherita", cat: "Frozen Foods", location: "Freezer", unit: "boxes", qty: 2, threshold: 1, expiry: 90 },
    { name: "Frozen Salmon Portions", cat: "Frozen Foods", location: "Freezer", unit: "packs", qty: 4, threshold: 2, expiry: 150 },
    { name: "Frozen Shrimp Peeled", cat: "Frozen Foods", location: "Freezer", unit: "kg", qty: 1, threshold: 0.5, expiry: 140 },
    { name: "Frozen Chicken Nuggets", cat: "Frozen Foods", location: "Freezer", unit: "packs", qty: 2, threshold: 1, expiry: 135 },
    { name: "Ice Cream Vanilla Bean", cat: "Frozen Foods", location: "Freezer", unit: "tubs", qty: 1, threshold: 1, expiry: 115 },
    { name: "Frozen Sweet Corn Kernels", cat: "Frozen Foods", location: "Freezer", unit: "bags", qty: 2, threshold: 1, expiry: 250 },
    { name: "Frozen Spinach Blocks", cat: "Frozen Foods", location: "Freezer", unit: "packs", qty: 2, threshold: 1, expiry: 205 },
    { name: "Frozen Wontons Shrimp", cat: "Frozen Foods", location: "Freezer", unit: "packs", qty: 1, threshold: 1, expiry: 100 },
    { name: "Frozen Garlic Bread", cat: "Frozen Foods", location: "Freezer", unit: "boxes", qty: 1, threshold: 1, expiry: 85 },
    { name: "Arabica Coffee Beans", cat: "Beverages", location: "Pantry", unit: "bags", qty: 2, threshold: 1, expiry: 180 },
    { name: "Earl Grey Tea Bags", cat: "Beverages", location: "Kitchen Cabinet", unit: "boxes", qty: 2, threshold: 1, expiry: 365 },
    { name: "Chamomile Herbal Tea", cat: "Beverages", location: "Kitchen Cabinet", unit: "boxes", qty: 1, threshold: 1, expiry: 340 },
    { name: "Sparkling Mineral Water", cat: "Beverages", location: "Fridge", unit: "bottles", qty: 8, threshold: 4, expiry: 270 },
    { name: "Oat Milk Barista Edition", cat: "Beverages", location: "Pantry", unit: "cartons", qty: 6, threshold: 2, expiry: 150 },
    { name: "UHT Whole Milk Pack", cat: "Dairy & Eggs", location: "Pantry", unit: "cartons", qty: 12, threshold: 4, expiry: 190 },
    { name: "Coconut Water 100%", cat: "Beverages", location: "Pantry", unit: "cartons", qty: 6, threshold: 2, expiry: 160 },
    { name: "Apple Juice Clear", cat: "Beverages", location: "Pantry", unit: "cartons", qty: 3, threshold: 1, expiry: 175 },
    { name: "Roasted Almonds Unsalted", cat: "Snacks & Bakery", location: "Pantry", unit: "packs", qty: 3, threshold: 1, expiry: 130 },
    { name: "Cashew Nuts Honey", cat: "Snacks & Bakery", location: "Pantry", unit: "packs", qty: 2, threshold: 1, expiry: 125 },
    { name: "Dark Chocolate 70%", cat: "Snacks & Bakery", location: "Pantry", unit: "bars", qty: 4, threshold: 2, expiry: 210 },
    { name: "Potato Chips Sea Salt", cat: "Snacks & Bakery", location: "Pantry", unit: "bags", qty: 3, threshold: 1, expiry: 95 },
    { name: "Rice Crackers Original", cat: "Snacks & Bakery", location: "Pantry", unit: "packs", qty: 2, threshold: 1, expiry: 140 },
    { name: "Granola Berry Crunch", cat: "Snacks & Bakery", location: "Pantry", unit: "boxes", qty: 2, threshold: 1, expiry: 155 },
    { name: "Whole Grain Crackers", cat: "Snacks & Bakery", location: "Pantry", unit: "boxes", qty: 1, threshold: 1, expiry: 120 },
    { name: "Dried Mango Slices", cat: "Snacks & Bakery", location: "Pantry", unit: "packs", qty: 2, threshold: 1, expiry: 145 },
    { name: "Trail Mix Classic", cat: "Snacks & Bakery", location: "Pantry", unit: "packs", qty: 2, threshold: 1, expiry: 165 },
    { name: "Popcorn Kernels", cat: "Snacks & Bakery", location: "Pantry", unit: "bags", qty: 1, threshold: 1, expiry: 320 },
    { name: "Paracetamol 500mg", cat: "Medicine & First Aid", location: "Medicine Box", unit: "strips", qty: 3, threshold: 1, expiry: 420 },
    { name: "Ibuprofen 400mg", cat: "Medicine & First Aid", location: "Medicine Box", unit: "strips", qty: 2, threshold: 1, expiry: 380 },
    { name: "Oral Rehydration Salts", cat: "Medicine & First Aid", location: "Medicine Box", unit: "sachets", qty: 10, threshold: 4, expiry: 460 },
    { name: "Antiseptic Alcohol 70%", cat: "Medicine & First Aid", location: "Medicine Box", unit: "bottles", qty: 2, threshold: 1, expiry: 500 },
    { name: "Saline Nasal Spray", cat: "Medicine & First Aid", location: "Medicine Box", unit: "bottles", qty: 1, threshold: 1, expiry: 290 },
    { name: "Vitamin C 1000mg", cat: "Medicine & First Aid", location: "Medicine Box", unit: "bottles", qty: 1, threshold: 1, expiry: 310 },
    { name: "Multivitamin Daily", cat: "Medicine & First Aid", location: "Medicine Box", unit: "bottles", qty: 1, threshold: 1, expiry: 340 },
    { name: "Electrolyte Lozenges", cat: "Medicine & First Aid", location: "Medicine Box", unit: "packs", qty: 2, threshold: 1, expiry: 260 },
    { name: "Carrots Organic", cat: "Produce", location: "Fridge", unit: "kg", qty: 1, threshold: 0.5, expiry: 21 },
    { name: "Yellow Onions", cat: "Produce", location: "Pantry", unit: "kg", qty: 1.5, threshold: 0.5, expiry: 35 },
    { name: "Garlic Bulbs", cat: "Produce", location: "Pantry", unit: "g", qty: 300, threshold: 100, expiry: 45 },
    { name: "Sweet Potatoes", cat: "Produce", location: "Pantry", unit: "kg", qty: 1.2, threshold: 0.5, expiry: 28 },
    { name: "Russet Potatoes", cat: "Produce", location: "Pantry", unit: "kg", qty: 2, threshold: 1, expiry: 30 },
    { name: "Apples Fuji", cat: "Produce", location: "Fridge", unit: "pcs", qty: 6, threshold: 3, expiry: 18 },
    { name: "Oranges Navel", cat: "Produce", location: "Fridge", unit: "pcs", qty: 5, threshold: 2, expiry: 16 },
    { name: "Ginger Root Fresh", cat: "Produce", location: "Fridge", unit: "g", qty: 250, threshold: 100, expiry: 22 },
    { name: "Butter Unsalted 250g", cat: "Dairy & Eggs", location: "Fridge", unit: "blocks", qty: 2, threshold: 1, expiry: 40 },
    { name: "Parmesan Cheese Wedge", cat: "Dairy & Eggs", location: "Fridge", unit: "g", qty: 200, threshold: 100, expiry: 65 },
    { name: "Condensed Milk Sweetened", cat: "Dairy & Eggs", location: "Pantry", unit: "cans", qty: 3, threshold: 1, expiry: 270 },
    { name: "Evaporated Milk", cat: "Dairy & Eggs", location: "Pantry", unit: "cans", qty: 2, threshold: 1, expiry: 240 },
    { name: "Beef Striploin Frozen", cat: "Meat & Seafood", location: "Freezer", unit: "kg", qty: 1.2, threshold: 0.5, expiry: 130 },
    { name: "Pork Belly Slices", cat: "Meat & Seafood", location: "Freezer", unit: "kg", qty: 0.9, threshold: 0.5, expiry: 110 },
  ];

  for (const t of normalTemplates) {
    base.push({
      name: t.name,
      cat: t.cat,
      location: t.location,
      unit: t.unit,
      qty: t.qty,
      threshold: t.threshold,
      purchaseOffset: -Math.max(1, Math.min(30, Math.floor(t.expiry / 10))),
      expiryOffset: t.expiry,
    });
  }

  return base;
}

const CONDO_ITEMS: CatalogSeedItem[] = [
  { name: "Cold Brew Coffee Concentrate", cat: "Drinks", location: "Fridge", unit: "bottles", qty: 1, threshold: 1, purchaseOffset: -5, expiryOffset: 2 },
  { name: "Sparkling Yuzu Soda", cat: "Drinks", location: "Fridge", unit: "cans", qty: 4, threshold: 6, purchaseOffset: -10, expiryOffset: 60 },
  { name: "Thai Jasmine Rice 2kg", cat: "Dry Goods", location: "Kitchen Cabinet", unit: "bags", qty: 1, threshold: 1, purchaseOffset: -14, expiryOffset: 240 },
  { name: "Instant Oatmeal Cups", cat: "Dry Goods", location: "Kitchen Cabinet", unit: "cups", qty: 3, threshold: 2, purchaseOffset: -12, expiryOffset: 150 },
  { name: "Cherry Tomatoes", cat: "Fresh Produce", location: "Fridge", unit: "packs", qty: 1, threshold: 1, purchaseOffset: -4, expiryOffset: -1 },
  { name: "Baby Romaine Lettuce", cat: "Fresh Produce", location: "Fridge", unit: "packs", qty: 1, threshold: 1, purchaseOffset: -3, expiryOffset: 3 },
  { name: "Green Apples", cat: "Fresh Produce", location: "Fridge", unit: "pcs", qty: 4, threshold: 2, purchaseOffset: -5, expiryOffset: 14 },
  { name: "Hand Soap Refill", cat: "Personal Care", location: "Bathroom Shelf", unit: "pouches", qty: 2, threshold: 1, purchaseOffset: -20, expiryOffset: null },
  { name: "Toothpaste Mint", cat: "Personal Care", location: "Bathroom Shelf", unit: "tubes", qty: 1, threshold: 1, purchaseOffset: -30, expiryOffset: 365 },
  { name: "Shampoo Gentle", cat: "Personal Care", location: "Bathroom Shelf", unit: "bottles", qty: 1, threshold: 1, purchaseOffset: -40, expiryOffset: null },
  { name: "Surface Disinfectant Wipes", cat: "Cleaning", location: "Kitchen Cabinet", unit: "packs", qty: 1, threshold: 2, purchaseOffset: -15, expiryOffset: null },
  { name: "Dish Soap Fragrance-Free", cat: "Cleaning", location: "Kitchen Cabinet", unit: "bottles", qty: 1, threshold: 1, purchaseOffset: -25, expiryOffset: null },
  { name: "Laundry Sheets Compact", cat: "Cleaning", location: "Balcony Storage", unit: "boxes", qty: 1, threshold: 1, purchaseOffset: -10, expiryOffset: null },
  { name: "Green Tea Bags Sencha", cat: "Drinks", location: "Kitchen Cabinet", unit: "boxes", qty: 1, threshold: 1, purchaseOffset: -20, expiryOffset: 300 },
  { name: "Mineral Water 1.5L", cat: "Drinks", location: "Balcony Storage", unit: "bottles", qty: 6, threshold: 4, purchaseOffset: -6, expiryOffset: 365 },
  { name: "Mixed Nuts Snack Pack", cat: "Dry Goods", location: "Kitchen Cabinet", unit: "packs", qty: 2, threshold: 1, purchaseOffset: -8, expiryOffset: 120 },
  { name: "Peanut Butter Jar", cat: "Dry Goods", location: "Kitchen Cabinet", unit: "jars", qty: 1, threshold: 1, purchaseOffset: -16, expiryOffset: 190 },
  { name: "Whole Wheat Pasta", cat: "Dry Goods", location: "Kitchen Cabinet", unit: "packs", qty: 2, threshold: 1, purchaseOffset: -21, expiryOffset: 220 },
  { name: "Avocado Fresh", cat: "Fresh Produce", location: "Countertop", unit: "pcs", qty: 2, threshold: 1, purchaseOffset: -2, expiryOffset: 1 },
  { name: "Lime Juice Bottle", cat: "Drinks", location: "Fridge", unit: "bottles", qty: 0.5, threshold: 0.5, purchaseOffset: -15, expiryOffset: 45 },
  { name: "Shower Gel Citrus", cat: "Personal Care", location: "Bathroom Shelf", unit: "bottles", qty: 1, threshold: 1, purchaseOffset: -22, expiryOffset: null },
  { name: "Cotton Pads", cat: "Personal Care", location: "Bathroom Shelf", unit: "packs", qty: 2, threshold: 1, purchaseOffset: -19, expiryOffset: null },
  { name: "Kitchen Sponges", cat: "Cleaning", location: "Kitchen Cabinet", unit: "pcs", qty: 2, threshold: 1, purchaseOffset: -11, expiryOffset: null },
  { name: "Old Protein Bar (Archived)", cat: "Dry Goods", location: "Kitchen Cabinet", unit: "bars", qty: 0, threshold: 1, purchaseOffset: -90, expiryOffset: -15, archivedDaysAgo: 10 },
  { name: "Expired Cold-Pressed Juice", cat: "Drinks", location: "Fridge", unit: "bottles", qty: 0.25, threshold: 1, purchaseOffset: -10, expiryOffset: -3 },
];

type SeedTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function cleanupSeedData(tx: SeedTx): Promise<void> {
  const existingUsers = await tx
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.email, [...SEED_USER_EMAILS]));
  const userIds = existingUsers.map((u) => u.id);

  if (userIds.length > 0) {
    // SA-08: Refuse destructive reset if any seed email belongs to a non-seed household
    const foreignMemberships = await tx
      .select({ householdId: householdMembers.householdId })
      .from(householdMembers)
      .innerJoin(households, eq(householdMembers.householdId, households.id))
      .where(
        and(
          inArray(householdMembers.userId, userIds),
          notInArray(households.name, [...SEED_HOUSEHOLD_NAMES])
        )
      )
      .limit(1);

    if (foreignMemberships.length > 0) {
      throw new Error(
        "Refusing --reset: one or more seed user emails are linked to non-seed households."
      );
    }

    // Delete only households created by seed users matching our canonical seed names
    await tx
      .delete(households)
      .where(
        and(
          inArray(households.createdBy, userIds),
          inArray(households.name, [...SEED_HOUSEHOLD_NAMES])
        )
      );
    await tx.delete(users).where(inArray(users.id, userIds));
  }
}

async function seedRich(): Promise<void> {
  assertSafeSeedEnvironment();

  const { password, source: passwordSource } = resolveSeedPassword();
  const passwordHash = await Bun.password.hash(password, {
    algorithm: "argon2id",
  });

  const summary: Record<string, number> = {};
  let skipped = false;

  // SA-08: Wrap optional reset, legacy cleanup, and all inserts in a single transaction
  await db.transaction(async (tx) => {
    if (shouldReset) {
      console.log("Resetting previous rich seed data (seed-owned rows only)...");
      await cleanupSeedData(tx);
    }

    const [existingAdmin] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, "mock-admin@homestock.local"))
      .limit(1);

    if (existingAdmin) {
      console.log("Rich seed data already exists. Pass --reset to recreate it safely.");
      skipped = true;
      return;
    }

    // If legacy minimal demo@homestock.local already exists, reuse it and reset only
    // its canonical seed household inside the same transaction (SA-08).
    const [legacyDemo] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, "demo@homestock.local"))
      .limit(1);
    if (legacyDemo) {
      await tx
        .delete(households)
        .where(
          and(
            eq(households.createdBy, legacyDemo.id),
            eq(households.name, "Bangkok Family Home")
          )
        );
    }

    // 1. Users (6)
    const userDefs = [
      { name: "Demo Owner", email: "demo@homestock.local", isActive: true, verified: true },
      { name: "Admin Niran", email: "mock-admin@homestock.local", isActive: true, verified: true },
      { name: "Member Mali", email: "mock-member1@homestock.local", isActive: true, verified: true },
      { name: "Member Somchai", email: "mock-member2@homestock.local", isActive: true, verified: true },
      { name: "Solo Kanya", email: "mock-solo@homestock.local", isActive: true, verified: true },
      { name: "Disabled Account", email: "mock-inactive@homestock.local", isActive: false, verified: false },
    ];

    const userMap = new Map<string, string>();
    for (const u of userDefs) {
      if (u.email === "demo@homestock.local" && legacyDemo) {
        userMap.set(u.email, legacyDemo.id);
      } else {
        const [inserted] = await tx
          .insert(users)
          .values({
            name: u.name,
            email: u.email,
            passwordHash,
            isActive: u.isActive,
            emailVerifiedAt: u.verified ? new Date() : null,
          })
          .returning({ id: users.id });
        userMap.set(u.email, inserted!.id);
      }
    }
    const ownerId = userMap.get("demo@homestock.local")!;
    const adminId = userMap.get("mock-admin@homestock.local")!;
    const member1Id = userMap.get("mock-member1@homestock.local")!;
    const member2Id = userMap.get("mock-member2@homestock.local")!;
    const soloId = userMap.get("mock-solo@homestock.local")!;
    summary.users = userDefs.length;

    // 2. Households (3)
    const [hh1] = await tx
      .insert(households)
      .values({ name: "Bangkok Family Home", timezone: "Asia/Bangkok", expiringSoonDays: 7, createdBy: ownerId })
      .returning();
    const [hh2] = await tx
      .insert(households)
      .values({ name: "Chiang Mai Condo", timezone: "Asia/Bangkok", expiringSoonDays: 5, createdBy: adminId })
      .returning();
    const [hh3] = await tx
      .insert(households)
      .values({ name: "Empty Starter Flat", timezone: "UTC", expiringSoonDays: 10, createdBy: soloId })
      .returning();
    summary.households = 3;

    // 3. Household Members (8)
    await tx.insert(householdMembers).values([
      { householdId: hh1!.id, userId: ownerId, role: "owner" },
      { householdId: hh1!.id, userId: adminId, role: "admin" },
      { householdId: hh1!.id, userId: member1Id, role: "member" },
      { householdId: hh1!.id, userId: member2Id, role: "member" },
      { householdId: hh2!.id, userId: adminId, role: "owner" },
      { householdId: hh2!.id, userId: member2Id, role: "admin" },
      { householdId: hh2!.id, userId: ownerId, role: "member" },
      { householdId: hh3!.id, userId: soloId, role: "owner" },
    ]);
    summary.household_members = 8;

    // 4. Categories (10 + 5 = 15)
    const hh1Cats = await tx
      .insert(categories)
      .values(HH1_CATEGORIES.map((c) => ({ householdId: hh1!.id, ...c })))
      .returning();
    const hh2Cats = await tx
      .insert(categories)
      .values(HH2_CATEGORIES.map((c) => ({ householdId: hh2!.id, ...c })))
      .returning();
    const hh1CatMap = new Map(hh1Cats.map((c) => [c.name, c.id]));
    const hh2CatMap = new Map(hh2Cats.map((c) => [c.name, c.id]));
    summary.categories = hh1Cats.length + hh2Cats.length;

    // 5. Inventory Items & Movements
    const hh1Catalog = buildBangkokCatalog();
    const actors = [ownerId, adminId, member1Id, member2Id];
    let totalItems = 0;
    let totalMovements = 0;

    const insertedHh1Items: Array<{ id: string; name: string; unit: string; qty: number; threshold: number; expiryOffset: number | null; archived: boolean }> = [];

    const seedCatalogForHousehold = async (
      householdId: string,
      catalog: CatalogSeedItem[],
      catMap: Map<string, string>,
      recordOut?: typeof insertedHh1Items
    ) => {
      for (let i = 0; i < catalog.length; i++) {
        const entry = catalog[i]!;
        const actor = actors[i % actors.length]!;
        const purchaseDate =
          entry.purchaseOffset !== null ? addDaysDateOnly(entry.purchaseOffset) : null;
        const expiryDate =
          entry.expiryOffset !== null ? addDaysDateOnly(entry.expiryOffset) : null;
        const archivedAt = entry.archivedDaysAgo
          ? addDaysTimestamp(-entry.archivedDaysAgo)
          : null;

        const [item] = await tx
          .insert(inventoryItems)
          .values({
            householdId,
            categoryId: entry.cat ? (catMap.get(entry.cat) ?? null) : null,
            name: entry.name,
            location: entry.location,
            quantity: fmtQty(entry.qty),
            unit: entry.unit,
            lowStockThreshold: fmtQty(entry.threshold),
            purchaseDate,
            expiryDate,
            notes: entry.notes ?? null,
            archivedAt,
            createdBy: actor,
          })
          .returning();

        totalItems += 1;
        if (recordOut) {
          recordOut.push({
            id: item!.id,
            name: entry.name,
            unit: entry.unit,
            qty: entry.qty,
            threshold: entry.threshold,
            expiryOffset: entry.expiryOffset,
            archived: Boolean(archivedAt),
          });
        }

        // Build mathematically consistent movement history (CHECK: after = before + change, >= 0)
        const finalQty = roundQuantity(entry.qty);
        const startQty = roundQuantity(finalQty + (i % 3 === 0 ? 2 : i % 3 === 1 ? 1 : 0));
        await tx.insert(inventoryMovements).values({
          householdId,
          inventoryItemId: item!.id,
          actorUserId: actor,
          movementType: "initial_stock",
          quantityBefore: "0.000",
          quantityChange: fmtQty(startQty),
          quantityAfter: fmtQty(startQty),
          reason: "Initial stock entry",
          createdAt: addDaysTimestamp(-(30 + (i % 60))),
        });
        totalMovements += 1;

        if (startQty > finalQty) {
          const delta = roundQuantity(startQty - finalQty);
          const mType =
            i % 5 === 0
              ? "decrease"
              : i % 5 === 1
                ? "adjustment"
                : i % 5 === 2
                  ? "correction"
                  : "consumption";
          await tx.insert(inventoryMovements).values({
            householdId,
            inventoryItemId: item!.id,
            actorUserId: actors[(i + 1) % actors.length]!,
            movementType: mType,
            quantityBefore: fmtQty(startQty),
            quantityChange: fmtQty(-delta),
            quantityAfter: fmtQty(finalQty),
            reason:
              mType === "consumption"
                ? "Household meal prep"
                : mType === "adjustment"
                  ? "Pantry count adjustment"
                  : mType === "correction"
                    ? "Corrected entry error"
                    : "Used for cooking",
            createdAt: addDaysTimestamp(-(1 + (i % 25))),
          });
          totalMovements += 1;
        } else if (i % 4 === 0 && finalQty > 0) {
          // Add an increase movement sequence for rich history variety
          const added = roundQuantity(Math.min(1, finalQty));
          const before = roundQuantity(finalQty - added);
          await tx.delete(inventoryMovements).where(eq(inventoryMovements.inventoryItemId, item!.id));
          await tx.insert(inventoryMovements).values([
            {
              householdId,
              inventoryItemId: item!.id,
              actorUserId: actor,
              movementType: "initial_stock",
              quantityBefore: "0.000",
              quantityChange: fmtQty(before),
              quantityAfter: fmtQty(before),
              reason: "Initial stock entry",
              createdAt: addDaysTimestamp(-(45 + (i % 30))),
            },
            {
              householdId,
              inventoryItemId: item!.id,
              actorUserId: actors[(i + 2) % actors.length]!,
              movementType: "increase",
              quantityBefore: fmtQty(before),
              quantityChange: fmtQty(added),
              quantityAfter: fmtQty(finalQty),
              reason: "Weekly grocery restock",
              createdAt: addDaysTimestamp(-(2 + (i % 15))),
            },
          ]);
          totalMovements += 1;
        }
      }
    };

    await seedCatalogForHousehold(hh1!.id, hh1Catalog, hh1CatMap, insertedHh1Items);
    await seedCatalogForHousehold(hh2!.id, CONDO_ITEMS, hh2CatMap);
    summary.inventory_items = totalItems;
    summary.inventory_movements = totalMovements;

    // 6. Invitations (8 covering pending/active, expired, accepted, revoked)
    const invRows = [
      { hh: hh1!.id, email: "pending-member1@homestock.local", role: "member" as const, exp: 7, accepted: null, revoked: null },
      { hh: hh1!.id, email: "pending-admin@homestock.local", role: "admin" as const, exp: 5, accepted: null, revoked: null },
      { hh: hh1!.id, email: "expired-invite@homestock.local", role: "member" as const, exp: -3, accepted: null, revoked: null },
      { hh: hh1!.id, email: "accepted-invite@homestock.local", role: "member" as const, exp: 10, accepted: addDaysTimestamp(-2), revoked: null },
      { hh: hh1!.id, email: "revoked-invite@homestock.local", role: "admin" as const, exp: 10, accepted: null, revoked: addDaysTimestamp(-1) },
      { hh: hh2!.id, email: "condo-guest@homestock.local", role: "member" as const, exp: 4, accepted: null, revoked: null },
      { hh: hh2!.id, email: "condo-expired@homestock.local", role: "member" as const, exp: -5, accepted: null, revoked: null },
      { hh: hh3!.id, email: "solo-friend@homestock.local", role: "member" as const, exp: 14, accepted: null, revoked: null },
    ];
    for (const inv of invRows) {
      await tx.insert(invitations).values({
        householdId: inv.hh,
        invitedEmail: inv.email,
        tokenHash: sha256Hex(generateOpaqueToken(32)),
        role: inv.role,
        expiresAt: addDaysTimestamp(inv.exp),
        acceptedAt: inv.accepted,
        revokedAt: inv.revoked,
        createdBy: inv.hh === hh2!.id ? adminId : inv.hh === hh3!.id ? soloId : ownerId,
      });
    }
    summary.invitations = invRows.length;

    // 7. Shopping List Items (28 — pending/purchased, linked/unlinked, Thai names)
    const activeItems = insertedHh1Items.filter((i) => !i.archived);
    const shoppingDefs: Array<{
      name: string;
      qty: number;
      unit: string;
      status: "pending" | "purchased";
      linked?: number;
      notes?: string;
    }> = [
      { name: "Fresh Milk 2L", qty: 2, unit: "bottles", status: "pending", linked: 1, notes: "Low fat preferred" },
      { name: "Baby Spinach", qty: 2, unit: "packs", status: "pending", linked: 0 },
      { name: "Greek Yogurt Plain", qty: 3, unit: "cups", status: "pending", linked: 2 },
      { name: "Organic Tofu Firm", qty: 2, unit: "packs", status: "pending", linked: 9 },
      { name: "2% Low-Fat Milk", qty: 2, unit: "cartons", status: "pending", linked: 16 },
      { name: "No_Sugar Cola Zero", qty: 12, unit: "cans", status: "pending", linked: 17 },
      { name: "Chicken Breast Fillets", qty: 1.5, unit: "kg", status: "pending", linked: 18 },
      { name: "Laundry Detergent Pods", qty: 2, unit: "packs", status: "pending", linked: 45 },
      { name: "Scrubbing Sponges", qty: 4, unit: "pcs", status: "pending", linked: 53 },
      { name: "Baking Soda", qty: 1, unit: "boxes", status: "pending", linked: 42 },
      { name: "น้ำแข็งถุง (Ice Bag)", qty: 2, unit: "bags", status: "pending", notes: "For weekend BBQ" },
      { name: "Fresh Basil (โหระพา)", qty: 2, unit: "bunches", status: "pending" },
      { name: "Sourdough Baguette", qty: 1, unit: "loaves", status: "pending" },
      { name: "Sparkling Water Case", qty: 1, unit: "boxes", status: "pending" },
      { name: "Paper Napkins", qty: 3, unit: "packs", status: "pending" },
      { name: "Kitchen Foil Extra Wide", qty: 1, unit: "rolls", status: "pending" },
      { name: "Jasmine Rice 5kg", qty: 1, unit: "bags", status: "purchased", notes: "Bought at Tops" },
      { name: "Free-Range Eggs", qty: 2, unit: "packs", status: "purchased" },
      { name: "Dishwashing Liquid", qty: 2, unit: "bottles", status: "purchased" },
      { name: "Toilet Paper (24 Rolls)", qty: 1, unit: "packs", status: "purchased" },
      { name: "Arabica Coffee Beans", qty: 1, unit: "bags", status: "purchased" },
      { name: "Raw Wildflower Honey", qty: 1, unit: "jars", status: "purchased" },
      { name: "Blueberries Fresh", qty: 2, unit: "boxes", status: "purchased" },
      { name: "Canned Chopped Tomatoes", qty: 6, unit: "cans", status: "purchased" },
      { name: "Soy Sauce Light", qty: 1, unit: "bottles", status: "purchased" },
      { name: "Carrots Organic", qty: 1, unit: "kg", status: "purchased" },
      { name: "Apples Fuji", qty: 6, unit: "pcs", status: "purchased" },
      { name: "Paracetamol 500mg", qty: 2, unit: "strips", status: "purchased" },
    ];
    for (let i = 0; i < shoppingDefs.length; i++) {
      const s = shoppingDefs[i]!;
      const linkedItem = s.linked !== undefined ? activeItems[s.linked] : undefined;
      await tx.insert(shoppingListItems).values({
        householdId: hh1!.id,
        inventoryItemId: linkedItem?.id ?? null,
        name: s.name,
        quantity: fmtQty(s.qty),
        unit: s.unit,
        status: s.status,
        notes: s.notes ?? null,
        createdBy: actors[i % actors.length]!,
      });
    }
    summary.shopping_list_items = shoppingDefs.length;

    // 8. Notification Preferences (6)
    await tx.insert(notificationPreferences).values([
      { householdId: hh1!.id, userId: ownerId, expiringSoonEnabled: true, expiredEnabled: true, lowStockEnabled: true },
      { householdId: hh1!.id, userId: adminId, expiringSoonEnabled: true, expiredEnabled: true, lowStockEnabled: false },
      { householdId: hh1!.id, userId: member1Id, expiringSoonEnabled: false, expiredEnabled: true, lowStockEnabled: false },
      { householdId: hh1!.id, userId: member2Id, expiringSoonEnabled: false, expiredEnabled: false, lowStockEnabled: false },
      { householdId: hh2!.id, userId: adminId, expiringSoonEnabled: true, expiredEnabled: true, lowStockEnabled: true },
      { householdId: hh2!.id, userId: ownerId, expiringSoonEnabled: true, expiredEnabled: true, lowStockEnabled: true },
    ]);
    summary.notification_preferences = 6;

    // 9. Notifications (32) + Per-user Notification Reads (20) + Notification Jobs (16)
    const notifItems = activeItems.filter(
      (i) => (i.expiryOffset !== null && i.expiryOffset <= 7) || i.qty <= i.threshold
    ).slice(0, 32);

    const insertedNotifIds: string[] = [];
    for (let i = 0; i < notifItems.length; i++) {
      const item = notifItems[i]!;
      const type =
        item.expiryOffset !== null && item.expiryOffset < 0
          ? "expired"
          : item.expiryOffset !== null && item.expiryOffset <= 7
            ? "expiring_soon"
            : "low_stock";
      const title =
        type === "expired"
          ? `${item.name} has expired`
          : type === "expiring_soon"
            ? `${item.name} expires soon`
            : `${item.name} is running low`;
      const message =
        type === "expired"
          ? `Expired ${Math.abs(item.expiryOffset!)} day(s) ago. Check and archive if discarded.`
          : type === "expiring_soon"
            ? item.expiryOffset === 0
              ? "Expires today! Consider using it soon."
              : `Expires in ${item.expiryOffset} day(s).`
            : `Only ${item.qty} ${item.unit} left (threshold: ${item.threshold}).`;
      const expiryDateStr =
        type === "low_stock" ? addDaysDateOnly(0) : addDaysDateOnly(item.expiryOffset ?? 0);
      const bucket =
        type === "low_stock"
          ? `day:${expiryDateStr}`
          : type === "expired"
            ? `exp:${expiryDateStr}`
            : `milestone:${[0, 1, 3, 7].find((o) => (item.expiryOffset ?? 7) <= o) ?? 7}:${expiryDateStr}`;

      const [notif] = await tx
        .insert(notifications)
        .values({
          householdId: hh1!.id,
          inventoryItemId: item.id,
          type,
          title,
          message,
          idempotencyKey: buildNotificationIdempotencyKey(
            hh1!.id,
            item.id,
            type,
            bucket
          ),
          createdAt: addDaysTimestamp(-(i % 14), -i),
        })
        .returning({ id: notifications.id });
      insertedNotifIds.push(notif!.id);
    }
    summary.notifications = insertedNotifIds.length;

    let readCount = 0;
    for (let i = 0; i < Math.min(14, insertedNotifIds.length); i++) {
      await tx.insert(notificationReads).values({
        householdId: hh1!.id,
        notificationId: insertedNotifIds[i]!,
        userId: ownerId,
        readAt: addDaysTimestamp(-Math.floor(i / 3)),
      });
      readCount += 1;
      if (i % 2 === 0) {
        await tx.insert(notificationReads).values({
          householdId: hh1!.id,
          notificationId: insertedNotifIds[i]!,
          userId: adminId,
          readAt: addDaysTimestamp(-Math.floor(i / 4)),
        });
        readCount += 1;
      }
    }
    summary.notification_reads = readCount;

    const jobStatuses: Array<"pending" | "processing" | "completed" | "failed"> = [
      "completed", "completed", "completed", "completed",
      "completed", "completed", "pending", "pending",
      "pending", "pending", "processing", "processing",
      "failed", "failed", "failed", "failed",
    ];
    let jobCount = 0;
    for (let i = 0; i < Math.min(jobStatuses.length, insertedNotifIds.length); i++) {
      const st = jobStatuses[i]!;
      await tx.insert(notificationJobs).values({
        householdId: hh1!.id,
        notificationId: insertedNotifIds[i]!,
        jobType: "dispatch_ws_notification",
        status: st,
        attempts: st === "failed" ? 5 : st === "completed" ? 1 : st === "processing" ? 1 : 0,
        maxAttempts: 5,
        lockedBy: st === "processing" ? "worker-seed-01" : null,
        lockedAt: st === "processing" ? new Date() : null,
        lastError:
          st === "failed"
            ? i % 2 === 0
              ? "Simulated transient Redis publish timeout"
              : "WebSocket subscriber disconnected unexpectedly"
            : null,
        scheduledAt: addDaysTimestamp(-(i % 7)),
      });
      jobCount += 1;
    }
    summary.notification_jobs = jobCount;

    // 10. Audit Logs (45 varied events)
    const auditActions = [
      { action: "auth.login_success", resourceType: "session" },
      { action: "inventory.created", resourceType: "inventory_item" },
      { action: "inventory.adjusted", resourceType: "inventory_item" },
      { action: "inventory.archived", resourceType: "inventory_item" },
      { action: "inventory.restored", resourceType: "inventory_item" },
      { action: "category.created", resourceType: "category" },
      { action: "invitation.created", resourceType: "invitation" },
      { action: "household.updated", resourceType: "household" },
      { action: "member.role_updated", resourceType: "household_member" },
    ];
    for (let i = 0; i < 45; i++) {
      const ev = auditActions[i % auditActions.length]!;
      await tx.insert(auditLogs).values({
        householdId: i % 5 === 0 ? hh2!.id : hh1!.id,
        actorUserId: actors[i % actors.length]!,
        action: ev.action,
        resourceType: ev.resourceType,
        resourceId: activeItems[i % activeItems.length]?.id ?? hh1!.id,
        metadata: { seeded: true, seq: i + 1 },
        ipAddress: `10.0.0.${(i % 20) + 1}`,
        userAgent: i % 2 === 0 ? "Mozilla/5.0 (Windows NT 10.0)" : "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)",
        createdAt: addDaysTimestamp(-(i % 30), -(i % 12)),
      });
    }
    summary.audit_logs = 45;

    // 11. Password Reset Tokens (2 hashed edge cases: 1 expired unused, 1 used)
    await tx.insert(passwordResetTokens).values([
      {
        userId: member1Id,
        tokenHash: sha256Hex(generateOpaqueToken(32)),
        expiresAt: addDaysTimestamp(-1),
        usedAt: null,
      },
      {
        userId: adminId,
        tokenHash: sha256Hex(generateOpaqueToken(32)),
        expiresAt: addDaysTimestamp(-2),
        usedAt: addDaysTimestamp(-2, 1),
      },
    ]);
    summary.password_reset_tokens = 2;
  });

  if (skipped) return;
  console.log("Rich seed completed successfully!");
  console.log(
    `Seed password source: ${passwordSource === "env" ? "SEED_DEMO_PASSWORD" : "ephemeral CSPRNG value (not logged)"}.`
  );
  console.log("Summary of inserted rows:");
  for (const [table, cnt] of Object.entries(summary)) {
    console.log(`  ${table.padEnd(28)} ${cnt}`);
  }
}

seedRich()
  .catch((err: unknown) => {
    console.error("Rich seed failed:", sanitizeErrorMessage(err));
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
