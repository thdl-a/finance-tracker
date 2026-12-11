/**
 * Institution presets. IMPORTANT: none of these were built from real export samples; they
 * encode best knowledge of each institution's CSV header row and are all `verified: false`.
 * A wrong preset is never a dead end: detection falls back to "no preset" and the UI offers
 * manual column mapping (see mapping.ts `suggestMapping`).
 *
 * Sign conventions below are the SOURCE's; mappings convert to app convention
 * (positive = money out).
 */
import type { CategoryKey } from "@/core/categories";
import type { ColumnMapping } from "./mapping";

export interface CsvPreset {
  id: string;
  institution: string;
  label: string;
  accountKind: "bank" | "card";
  verified: false;
  /** Expected header row. Used for detection scoring; extra/missing columns lower confidence. */
  headerSignature: string[];
  mapping: ColumnMapping;
  /** Issuer category (case-insensitive) → app category. Unlisted categories stay `undefined`. */
  categoryMap?: Record<string, CategoryKey>;
}

/** Card-side payment descriptions ("AUTOMATIC PAYMENT - THANK YOU", "DIRECTPAY FULL BALANCE"...). */
export const CARD_PAYMENT_PATTERNS = [
  String.raw`^(?:automatic|auto|online|mobile|internet|electronic)\s+(?:payment|pmt|pymt)\b`,
  String.raw`\bautopay\b`,
  String.raw`\bdirect\s?pay\b`,
  String.raw`\be-?payment\b`,
  String.raw`\b(?:mobile|online|auto|web)\s+(?:pymt|pmt)\b`,
];

/** Bank-side payments to card issuers ("CHASE CREDIT CRD AUTOPAY", "AMEX EPAYMENT ACH PMT"...). */
export const CARD_ISSUER_PAYMENT_PATTERNS = [
  String.raw`\bchase\s+credit\s+crd\b`,
  String.raw`\bamex\s+e-?payment\b`,
  String.raw`\bamerican\s+express\b.*\b(?:ach\s+pmt|payment|pymt)\b`,
  String.raw`\bcapital\s+one\b.*\b(?:pmt|pymt|payment|crcardpmt)\b`,
  String.raw`\bdiscover\b.*\b(?:e-?payment|payment|pmt)\b`,
  String.raw`\bciti\s*(?:card)?\b.*\b(?:online|autopay|payment|pmt)\b`,
];

const chaseCard: CsvPreset = {
  id: "chase-card",
  institution: "Chase",
  label: "Chase credit card",
  accountKind: "card",
  verified: false,
  headerSignature: ["Transaction Date", "Post Date", "Description", "Category", "Type", "Amount", "Memo"],
  mapping: {
    dateColumn: "Transaction Date",
    descriptionColumn: "Description",
    categoryColumn: "Category",
    // Purchases are negative, payments/refunds positive.
    amount: { kind: "single", column: "Amount", invert: true },
    transfer: { typeColumn: "Type", typeValues: ["Payment"], descriptionPatterns: CARD_PAYMENT_PATTERNS },
  },
  categoryMap: {
    "Food & Drink": "dining",
    Groceries: "groceries",
    Gas: "gas",
    Travel: "travel",
    Entertainment: "entertainment",
    "Health & Wellness": "health",
    "Bills & Utilities": "utilities",
  },
};

const chaseChecking: CsvPreset = {
  id: "chase-checking",
  institution: "Chase",
  label: "Chase checking",
  accountKind: "bank",
  verified: false,
  headerSignature: ["Details", "Posting Date", "Description", "Amount", "Type", "Balance", "Check or Slip #"],
  mapping: {
    dateColumn: "Posting Date",
    descriptionColumn: "Description",
    // Debits are negative, credits positive.
    amount: { kind: "single", column: "Amount", invert: true },
    transfer: { typeColumn: "Type", typeValues: ["ACCT_XFER"], descriptionPatterns: CARD_ISSUER_PAYMENT_PATTERNS },
  },
};

const tdBank: CsvPreset = {
  id: "td-bank-checking",
  institution: "TD Bank",
  label: "TD Bank checking",
  accountKind: "bank",
  verified: false,
  // Minimal core; real exports may add columns (e.g. Transaction Type, Check Number), which only
  // lowers confidence slightly. TD exports are also reported to have NO header row: in that case
  // use manual mapping with positional refs (#1, #2, ...).
  headerSignature: ["Date", "Description", "Debit", "Credit", "Balance"],
  mapping: {
    dateColumn: "Date",
    descriptionColumn: "Description",
    amount: { kind: "debitCredit", debitColumn: "Debit", creditColumn: "Credit" },
    transfer: { descriptionPatterns: CARD_ISSUER_PAYMENT_PATTERNS },
  },
};

const ally: CsvPreset = {
  id: "ally-bank",
  institution: "Ally",
  label: "Ally Bank",
  accountKind: "bank",
  verified: false,
  headerSignature: ["Date", "Time", "Amount", "Type", "Description"],
  mapping: {
    dateColumn: "Date",
    descriptionColumn: "Description",
    // Withdrawals negative, deposits positive.
    amount: { kind: "single", column: "Amount", invert: true },
    transfer: { descriptionPatterns: CARD_ISSUER_PAYMENT_PATTERNS },
  },
};

const amex: CsvPreset = {
  id: "amex-card",
  institution: "American Express",
  label: "American Express",
  accountKind: "card",
  verified: false,
  headerSignature: [
    "Date",
    "Description",
    "Card Member",
    "Account #",
    "Amount",
    "Extended Details",
    "Appears On Your Statement As",
    "Address",
    "City/State",
    "Zip Code",
    "Country",
    "Reference",
    "Category",
  ],
  mapping: {
    dateColumn: "Date",
    descriptionColumn: "Description",
    categoryColumn: "Category",
    // Charges positive, payments/credits negative: already app convention.
    amount: { kind: "single", column: "Amount" },
    transfer: { descriptionPatterns: CARD_PAYMENT_PATTERNS },
  },
  categoryMap: {
    "Restaurant-Restaurant": "dining",
    "Restaurant-Bar & Café": "dining",
    "Restaurant-Bar & Cafe": "dining",
    "Merchandise & Supplies-Groceries": "groceries",
    "Merchandise & Supplies-Wholesale Stores": "wholesale",
    "Merchandise & Supplies-Internet Purchase": "online_shopping",
    "Merchandise & Supplies-Pharmacies": "drugstore",
    "Transportation-Fuel": "gas",
    "Transportation-Taxis & Coach": "transit",
    "Transportation-Rail Services": "transit",
    "Travel-Airline": "travel",
    "Travel-Lodging": "travel",
    "Travel-Travel Agencies": "travel",
    "Communications-Cellular": "phone",
    "Entertainment-General Events": "entertainment",
    "Entertainment-Music & Video": "streaming",
  },
};

const capitalOne: CsvPreset = {
  id: "capital-one-card",
  institution: "Capital One",
  label: "Capital One credit card",
  accountKind: "card",
  verified: false,
  headerSignature: ["Transaction Date", "Posted Date", "Card No.", "Description", "Category", "Debit", "Credit"],
  mapping: {
    dateColumn: "Transaction Date",
    descriptionColumn: "Description",
    categoryColumn: "Category",
    amount: { kind: "debitCredit", debitColumn: "Debit", creditColumn: "Credit" },
    // "Payment/Credit" is also used for merchant refunds, so payments are matched by description only.
    transfer: { descriptionPatterns: CARD_PAYMENT_PATTERNS },
  },
  categoryMap: {
    Dining: "dining",
    "Gas/Automotive": "gas",
    Airfare: "travel",
    Lodging: "travel",
    "Other Travel": "travel",
    "Phone/Cable": "phone",
    Internet: "phone",
    "Health Care": "health",
    Entertainment: "entertainment",
  },
};

const discover: CsvPreset = {
  id: "discover-card",
  institution: "Discover",
  label: "Discover card",
  accountKind: "card",
  verified: false,
  headerSignature: ["Trans. Date", "Post Date", "Description", "Amount", "Category"],
  mapping: {
    dateColumn: "Trans. Date",
    descriptionColumn: "Description",
    categoryColumn: "Category",
    // Purchases positive, payments/credits negative: already app convention.
    amount: { kind: "single", column: "Amount" },
    transfer: { descriptionPatterns: CARD_PAYMENT_PATTERNS },
  },
  categoryMap: {
    Restaurants: "dining",
    Supermarkets: "groceries",
    Gasoline: "gas",
    "Home Improvement": "home_improvement",
    "Medical Services": "health",
  },
};

const citi: CsvPreset = {
  id: "citi-card",
  institution: "Citi",
  label: "Citi card (incl. My Best Buy)",
  accountKind: "card",
  verified: false,
  headerSignature: ["Status", "Date", "Description", "Debit", "Credit"],
  mapping: {
    dateColumn: "Date",
    descriptionColumn: "Description",
    // Debit column is reportedly printed as negative numbers; magnitudes are used so either works.
    amount: { kind: "debitCredit", debitColumn: "Debit", creditColumn: "Credit" },
    transfer: { descriptionPatterns: CARD_PAYMENT_PATTERNS },
  },
};

export const PRESETS: readonly CsvPreset[] = [
  chaseCard,
  chaseChecking,
  tdBank,
  ally,
  amex,
  capitalOne,
  discover,
  citi,
];

export function getPreset(id: string): CsvPreset | undefined {
  return PRESETS.find((p) => p.id === id);
}
