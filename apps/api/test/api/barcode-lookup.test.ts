import { describe, expect, it } from "bun:test";
import { lookupBarcodeExternal } from "../../src/modules/inventory/barcode-lookup";

describe("lookupBarcodeExternal", () => {
  it("rejects invalid barcode format without calling fetch", async () => {
    let called = false;
    const result = await lookupBarcodeExternal("../evil", async () => {
      called = true;
      return new Response("{}", { status: 200 });
    });

    expect(called).toBe(false);
    expect(result.found).toBe(false);
    expect(result.name).toBeNull();
  });

  it("parses Open Food Facts response cleanly", async () => {
    const result = await lookupBarcodeExternal("8850123456789", async () =>
      new Response(
        JSON.stringify({
          status: 1,
          product: {
            product_name_th: "นมสดออร์แกนิก",
            brands: "HomeFarm",
            quantity: "1 L",
          },
        }),
        { status: 200 }
      )
    );

    expect(result).toEqual({
      found: true,
      barcode: "8850123456789",
      name: "นมสดออร์แกนิก",
      brand: "HomeFarm",
      quantityText: "1 L",
      source: "openfoodfacts",
    });
  });

  it("returns found: false on upstream error", async () => {
    const result = await lookupBarcodeExternal("8850123456789", async () => {
      throw new Error("Network down");
    });

    expect(result.found).toBe(false);
  });
});
