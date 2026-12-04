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
  other: "Everything else",
} as const;

export type CategoryKey = keyof typeof CATEGORIES;
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as CategoryKey[];
