import { Decimal } from "@prisma/client/runtime/library";

type StockTxn = {
  txnType: "STOCK_IN" | "STOCK_OUT" | "ADJUSTMENT" | "SALE";
  entryUnit: "BASE_UNIT" | "PACKAGE" | "BOX" | "SKID";
  entryQuantity: Decimal | number;
};

type PackagingFactors = {
  packageSize: Decimal | number | null;
  unitsPerBox: number | null;
  boxesPerSkid: number | null;
};

/**
 * How many base units (KG/L) one unit of the given entry tier represents.
 * PACKAGE = packageSize. BOX = packageSize * unitsPerBox.
 * SKID = packageSize * unitsPerBox * boxesPerSkid.
 * Falls back to 1 for any missing factor rather than throwing — a product
 * without box/skid tiers simply can't be entered at that level in the UI.
 */
export function conversionFactor(entryUnit: StockTxn["entryUnit"], factors: PackagingFactors): number {
  const packageSize = Number(factors.packageSize ?? 1);
  const unitsPerBox = factors.unitsPerBox ?? 1;
  const boxesPerSkid = factors.boxesPerSkid ?? 1;

  switch (entryUnit) {
    case "BASE_UNIT":
      return 1;
    case "PACKAGE":
      return packageSize;
    case "BOX":
      return packageSize * unitsPerBox;
    case "SKID":
      return packageSize * unitsPerBox * boxesPerSkid;
  }
}

/** Current stock, in base units (KG/L), from a product's full transaction history. */
export function currentQuantity(transactions: StockTxn[], factors: PackagingFactors): number {
  return transactions.reduce((total, txn) => {
    const baseQty = Number(txn.entryQuantity) * conversionFactor(txn.entryUnit, factors);
    const sign = txn.txnType === "STOCK_OUT" || txn.txnType === "SALE" ? -1 : 1;
    return total + sign * baseQty;
  }, 0);
}

type ProductForGrouping = {
  id: string;
  name: string;
  variant?: string | null;
  packageType?: string | null;
  packageSize?: Decimal | number | string | null;
  unit: string;
};

export type ProductLine = {
  key: string;
  label: string;
  products: ProductForGrouping[];
};

/** Groups individual SKUs (Product rows) into the product lines a non-technical user picks from first. */
export function groupProductLines(products: ProductForGrouping[]): ProductLine[] {
  const map = new Map<string, ProductLine>();
  for (const p of products) {
    const key = `${p.name}__${p.variant ?? ""}`;
    const label = [p.name, p.variant].filter(Boolean).join(" ");
    if (!map.has(key)) map.set(key, { key, label, products: [] });
    map.get(key)!.products.push(p);
  }
  return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
}

/** e.g. "Drum - 181.4kg" — the second dropdown, scoped to whichever product line was picked. */
/** Normalizes a package size to a common "large unit" scale (kg/L) so that
 * mixed-unit sorting compares true physical size, not raw numbers — without
 * this, "500 gm" would sort above "2 kg" since 500 > 2 numerically. */
function normalizedPackageSize(size: number, unit: string): number {
  const u = unit.toLowerCase();
  if (u === "gm" || u === "g" || u === "ml") return size / 1000;
  return size;
}

/** Descending comparator for package size, unit-aware. Use this anywhere
 * packages within a product line are listed or sorted — dropdowns, the
 * inventory display, anywhere — so a newly added package (any size, any
 * unit) automatically lands in the correct largest-to-smallest position
 * with no manual ordering needed. */
export function comparePackageSizeDesc(
  a: { packageSize?: Decimal | number | string | null; unit: string },
  b: { packageSize?: Decimal | number | string | null; unit: string }
): number {
  const aSize = normalizedPackageSize(Number(a.packageSize ?? 0), a.unit);
  const bSize = normalizedPackageSize(Number(b.packageSize ?? 0), b.unit);
  return bSize - aSize;
}

export function packageLabel(p: { packageType?: string | null; packageSize?: Decimal | number | string | null; unit: string }): string {
  if (!p.packageType) return p.unit;
  const size = p.packageSize != null ? `${Number(p.packageSize)}${p.unit}` : p.unit;
  return `${p.packageType} - ${size}`;
}

type ProductForDisplay = {
  name: string;
  variant?: string | null;
  packageType?: string | null;
  packageSize?: Decimal | number | string | null;
  unit: string;
  description?: string | null;
};

/** e.g. "Drum (181.4KG)" — matches the Activity column on CNC's real invoices. */
export function deriveActivity(product: ProductForDisplay): string {
  if (!product.packageType) return "";
  const size = product.packageSize != null ? `${Number(product.packageSize)}${product.unit}` : product.unit;
  return `${product.packageType} (${size})`;
}

/** e.g. "Hector Grease 4" — falls back to name+variant unless the product has an explicit override. */
export function deriveDescription(product: ProductForDisplay): string {
  if (product.description) return product.description;
  return [product.name, product.variant].filter(Boolean).join(" ");
}

type LineItem = { unitPrice: Decimal | number; quantity: Decimal | number };

export function lineTotal(item: LineItem): number {
  return Number(item.unitPrice) * Number(item.quantity);
}

export function subtotal(lineItems: LineItem[]): number {
  return lineItems.reduce((sum, item) => sum + lineTotal(item), 0);
}

export function invoiceTotals(
  lineItems: LineItem[],
  gstHstRate: Decimal | number,
  pstQstRate: Decimal | number,
  otherChargesAmount: Decimal | number = 0,
  creditAmount: Decimal | number = 0
) {
  const sub = subtotal(lineItems);
  const taxBase = sub + Number(otherChargesAmount) - Number(creditAmount);
  const gstHstAmount = taxBase * Number(gstHstRate);
  const pstQstAmount = taxBase * Number(pstQstRate);
  return {
    subtotal: sub,
    otherChargesAmount: Number(otherChargesAmount),
    creditAmount: Number(creditAmount),
    gstHstAmount,
    pstQstAmount,
    total: taxBase + gstHstAmount + pstQstAmount,
  };
}

/** The short label CNC's invoices show in the Tax column per line, e.g. "GST" or "HST". */
export function taxLabel(taxType: string): string {
  if (taxType === "HST") return "HST";
  if (taxType === "GST + QST") return "GST/QST";
  if (taxType === "GST + PST") return "GST/PST";
  return "GST";
}


/** Returns an error message if the credit is invalid, otherwise null. */
export function creditError(
  lineItems: LineItem[],
  otherChargesAmount: Decimal | number,
  creditAmount: Decimal | number
): string | null {
  const credit = Number(creditAmount);
  if (!Number.isFinite(credit) || credit < 0) return "Credit must be a positive amount.";
  const ceiling = subtotal(lineItems) + Number(otherChargesAmount);
  if (credit > ceiling + 0.005) return "Credit can't be more than the invoice subtotal.";
  return null;
}

// ── Tax policy ───────────────────────────────────────────────────────────────
// CNC is registered in Ontario. Ontario customers are charged Ontario's HST
// (13%, from the ProvinceTaxRate table). Customers in EVERY other province are
// charged a flat 5% GST only — no PST/QST, no provincial HST.
// This is the ONE place that rule lives. To change it, change it here.
export const HOME_PROVINCE = "ON";
export const OUT_OF_PROVINCE_GST_RATE = 0.05;

type ProvinceRateRow = {
  province: string;
  taxType: string;
  gstHstRate: Decimal | number | string;
  pstQstRate: Decimal | number | string;
};

const pct = (rate: number, digits: number) => `${(rate * 100).toFixed(digits)}%`;

export function effectiveTaxRates(province: ProvinceRateRow | null | undefined) {
  if (!province) {
    return {
      taxType: null as string | null,
      gstHstRate: 0,
      pstQstRate: 0,
      taxLabel: null as string | null,
      gstHstRateDisplay: "0%",
      pstQstRateDisplay: null as string | null,
    };
  }

  if (province.province === HOME_PROVINCE) {
    const gst = Number(province.gstHstRate);
    const pst = Number(province.pstQstRate);
    return {
      taxType: province.taxType as string | null,
      gstHstRate: gst,
      pstQstRate: pst,
      taxLabel: taxLabel(province.taxType) as string | null,
      gstHstRateDisplay: pct(gst, 0),
      pstQstRateDisplay: pst > 0 ? pct(pst, 3) : null,
    };
  }

  return {
    taxType: "GST only" as string | null,
    gstHstRate: OUT_OF_PROVINCE_GST_RATE,
    pstQstRate: 0,
    taxLabel: "GST" as string | null,
    gstHstRateDisplay: pct(OUT_OF_PROVINCE_GST_RATE, 0),
    pstQstRateDisplay: null as string | null,
  };
}

/** Totals + tax label/rate strings for a saved invoice. Used by every API route. */
export function computeInvoice(invoice: {
  lineItems: LineItem[];
  otherChargesAmount: Decimal | number;
  creditAmount?: Decimal | number | null;
  customer: { province: ProvinceRateRow | null };
}) {
  const rates = effectiveTaxRates(invoice.customer.province);
  const totals = invoiceTotals(
    invoice.lineItems,
    rates.gstHstRate,
    rates.pstQstRate,
    invoice.otherChargesAmount,
    invoice.creditAmount ?? 0
  );
  return {
    ...totals,
    taxLabel: rates.taxLabel,
    gstHstRateDisplay: rates.gstHstRateDisplay,
    pstQstRateDisplay: rates.pstQstRateDisplay,
  };
}


/**
 * Next invoice number in CNC's format, e.g. "CNC-INV 3017". Pass in the
 * highest existing number (see extractInvoiceNumber below) so it continues
 * the real sequence.
 */
export function nextInvoiceNumber(lastInvoiceNumber: number): string {
  return `CNC-INV ${lastInvoiceNumber + 1}`;
}

/** Pulls the trailing number out of any invoice number format — handles old
 * plain-number invoices ("3016"), the new "CNC-INV 3017" format, and any
 * manually-typed custom number, as long as it ends in digits. */
export function extractInvoiceNumber(invoiceNumber: string): number {
  const match = invoiceNumber.match(/(\d+)\s*$/);
  return match ? parseInt(match[1], 10) : 0;
}