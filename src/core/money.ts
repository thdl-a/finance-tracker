/** Money helpers. All amounts are integer cents. */

export type Cents = number;

/** Parse "1,234.56", "$12", 12.5 → cents. Throws on garbage. */
export function toCents(value: string | number): Cents {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Invalid amount: ${value}`);
    return Math.round(value * 100);
  }
  const cleaned = value.trim().replace(/[$,\s]/g, "");
  const negative = /^\(.*\)$/.test(cleaned) || cleaned.startsWith("-");
  const digits = cleaned.replace(/[()\-+]/g, "");
  if (!/^\d*(\.\d*)?$/.test(digits) || digits === "" || digits === ".") {
    throw new Error(`Invalid amount: "${value}"`);
  }
  const [whole, frac = ""] = digits.split(".");
  const cents = Number(whole || "0") * 100 + Number((frac + "00").slice(0, 2)) + (Number(frac[2] ?? 0) >= 5 ? 1 : 0);
  return negative ? -cents : cents;
}

export function fromCents(cents: Cents): number {
  return cents / 100;
}

export function formatMoney(cents: Cents, currency = "USD", opts: { compact?: boolean } = {}): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    notation: opts.compact ? "compact" : "standard",
    maximumFractionDigits: opts.compact ? 1 : 2,
  }).format(cents / 100);
}

export function formatPct(rate: number, digits = 2): string {
  // Trim trailing zeros after the decimal point only ("30.00" → "30", never "3").
  return `${(rate * 100).toFixed(digits).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")}%`;
}

export function sum(values: Cents[]): Cents {
  return values.reduce((a, b) => a + b, 0);
}
