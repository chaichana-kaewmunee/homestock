import type { BarcodeLookupDTO } from "@homestock/shared";

const BARCODE_PATTERN = /^[0-9A-Za-z-]{4,64}$/;

/**
 * Looks up product metadata by barcode from Open Food Facts with strict input
 * validation and a short timeout. Never throws on upstream 404 or network failure.
 */
export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export async function lookupBarcodeExternal(
  rawCode: string,
  fetchImpl: FetchLike = fetch
): Promise<BarcodeLookupDTO> {
  const barcode = rawCode.trim();
  if (!BARCODE_PATTERN.test(barcode)) {
    return {
      found: false,
      barcode,
      name: null,
      brand: null,
      quantityText: null,
      source: "openfoodfacts",
    };
  }

  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
      barcode
    )}.json?fields=product_name,product_name_en,product_name_th,brands,quantity`;
    const res = await fetchImpl(url, {
      method: "GET",
      redirect: "error",
      headers: {
        Accept: "application/json",
        "User-Agent": "HomeStock/1.0 (+https://github.com/chaichana-kaewmunee/homestock)",
      },
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return {
        found: false,
        barcode,
        name: null,
        brand: null,
        quantityText: null,
        source: "openfoodfacts",
      };
    }

    const body = (await res.json()) as {
      status?: number;
      product?: {
        product_name?: string;
        product_name_en?: string;
        product_name_th?: string;
        brands?: string;
        quantity?: string;
      };
    };

    if (body.status !== 1 || !body.product) {
      return {
        found: false,
        barcode,
        name: null,
        brand: null,
        quantityText: null,
        source: "openfoodfacts",
      };
    }

    const name =
      body.product.product_name_th?.trim() ||
      body.product.product_name_en?.trim() ||
      body.product.product_name?.trim() ||
      null;

    if (!name) {
      return {
        found: false,
        barcode,
        name: null,
        brand: null,
        quantityText: null,
        source: "openfoodfacts",
      };
    }

    return {
      found: true,
      barcode,
      name: name.slice(0, 160),
      brand: body.product.brands?.trim().slice(0, 100) || null,
      quantityText: body.product.quantity?.trim().slice(0, 60) || null,
      source: "openfoodfacts",
    };
  } catch {
    return {
      found: false,
      barcode,
      name: null,
      brand: null,
      quantityText: null,
      source: "openfoodfacts",
    };
  }
}
