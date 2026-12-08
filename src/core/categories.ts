/** Spending/reward categories. Keys are stable identifiers used in reward rules and transactions. */
export const CATEGORIES = {
  groceries: "Groceries",
  dining: "Dining & restaurants",
  gas: "Gas & EV charging",
  travel: "Travel",
  transit: "Transit & rideshare",
  streaming: "Streaming services",
  drugstore: "Drugstores",
  online_shopping: "Online shopping",
  amazon: "Amazon",
  wholesale: "Wholesale clubs",
  home_improvement: "Home improvement",
  entertainment: "Entertainment",
  utilities: "Utilities",
  phone: "Phone & internet",
  insurance: "Insurance",
  housing: "Rent / mortgage",
  health: "Health & fitness",
  paypal: "PayPal",
  cash: "Cash & ATM",
  p2p: "Payments to people",
  other: "Everything else",
} as const;

export type CategoryKey = keyof typeof CATEGORIES;
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as CategoryKey[];

/** "merchant:american_red_cross" → "American Red Cross". */
export function merchantLabel(key: string): string {
  return key
    .replace(/^merchant:/, "")
    .split("_")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Display label for any category key. */
export function categoryLabel(key: string): string {
  return (CATEGORIES as Record<string, string>)[key] ?? merchantLabel(key);
}
