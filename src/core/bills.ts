/** Bills that don't come every month: how much to set aside monthly, and the next big one. */
import { monthlyEquivalent, nextDayOfMonth, rollForward, type Frequency, type ISODate } from "./dates";

export interface BillInput {
  name: string;
  amountCents: number;
  frequency: Frequency;
  nextChargeOn?: ISODate | null;
}

const NON_MONTHLY: Frequency[] = ["quarterly", "semiannual", "annual"];

/**
 * When an item next costs money: its own date rolled forward past `today`; or, for monthly-or-more-often
 * spending on a credit card with no date of its own (gas, groceries), the card's next due date.
 */
export function nextChargeDate(
  r: { nextChargeOn?: ISODate | null; frequency: Frequency },
  cardDueDay: number | null | undefined,
  today: ISODate,
): ISODate | null {
  if (r.nextChargeOn) return rollForward(r.nextChargeOn, r.frequency, today);
  if (cardDueDay && !NON_MONTHLY.includes(r.frequency)) return nextDayOfMonth(today, cardDueDay);
  return null;
}

export function setAside(items: BillInput[], today: ISODate) {
  const nonMonthly = items.filter((i) => NON_MONTHLY.includes(i.frequency));
  const monthlyCents = nonMonthly.reduce((s, i) => s + monthlyEquivalent(i.amountCents, i.frequency), 0);
  const upcoming = nonMonthly
    .filter((i) => i.nextChargeOn)
    .map((i) => ({ name: i.name, amountCents: i.amountCents, date: rollForward(i.nextChargeOn!, i.frequency, today) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const next = upcoming[0] ?? null;
  return { monthlyCents, count: nonMonthly.length, next };
}

/** Common bills people forget. `match` are lowercase words found in an existing item's name. */
export const COMMON_BILLS: { key: string; name: string; kind: "bill"; category: string; frequency: Frequency; match: string[] }[] = [
  { key: "electric", name: "Electric", kind: "bill", category: "utilities", frequency: "monthly", match: ["electric", "power"] },
  { key: "gas", name: "Gas / heating", kind: "bill", category: "utilities", frequency: "monthly", match: ["heating", "natural gas", "gas bill", "gas/", "gas /"] },
  { key: "water", name: "Water / trash", kind: "bill", category: "utilities", frequency: "monthly", match: ["water", "trash", "sewer", "garbage"] },
  { key: "internet", name: "Internet", kind: "bill", category: "phone", frequency: "monthly", match: ["internet", "wifi", "wi-fi", "broadband", "comcast", "xfinity", "fiber"] },
  { key: "phone", name: "Phone", kind: "bill", category: "phone", frequency: "monthly", match: ["phone", "mobile", "cell", "verizon", "t-mobile", "at&t"] },
  { key: "car_insurance", name: "Car insurance", kind: "bill", category: "insurance", frequency: "monthly", match: ["car insurance", "auto insurance", "geico", "progressive"] },
  { key: "car_registration", name: "Car registration (yearly)", kind: "bill", category: "other", frequency: "annual", match: ["car registration", "vehicle registration", "auto registration", "tag renewal", "dmv"] },
  { key: "health_insurance", name: "Health insurance premium", kind: "bill", category: "insurance", frequency: "monthly", match: ["health insurance", "medical premium", "health premium"] },
  { key: "childcare", name: "Childcare", kind: "bill", category: "other", frequency: "monthly", match: ["childcare", "daycare", "child care", "nanny", "preschool"] },
  { key: "gym", name: "Gym", kind: "bill", category: "health", frequency: "monthly", match: ["gym", "fitness", "ymca", "peloton"] },
];

/** Common bills not already covered by an existing item (matched on name words). */
export function missingCommonBills(existing: { name: string }[]) {
  const names = existing.map((e) => e.name.toLowerCase());
  return COMMON_BILLS.filter((b) => !names.some((n) => b.match.some((m) => containsWord(n, m))));
}

/** `term` appears in `text` as whole word(s): "automobile insurance" does not contain "mobile". */
export function containsWord(text: string, term: string): boolean {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Only require a boundary where the term itself starts/ends with a letter or digit ("gas/" may run on).
  const start = /^[a-z0-9]/.test(term) ? "(?<![a-z0-9])" : "";
  const end = /[a-z0-9]$/.test(term) ? "(?![a-z0-9])" : "";
  return new RegExp(`${start}${esc}${end}`).test(text);
}

/** Words in a bill's name that give away its category. First match wins. */
const CATEGORY_WORDS: [category: string, words: string[]][] = [
  ["housing", ["rent", "mortgage", "hoa", "landlord"]],
  ["insurance", ["insurance", "geico", "progressive", "allstate", "state farm", "premium"]],
  ["phone", ["phone", "mobile", "cell", "internet", "wifi", "wi-fi", "broadband", "comcast", "xfinity", "verizon", "t-mobile", "at&t", "spectrum", "fiber"]],
  ["utilities", ["electric", "power", "gas / heating", "heating", "water", "trash", "sewer", "garbage", "utility", "utilities"]],
  ["streaming", ["netflix", "hulu", "disney", "spotify", "max", "hbo", "youtube", "apple tv", "apple music", "paramount", "peacock", "prime video", "music", "streaming", "audible", "sirius"]],
  ["health", ["gym", "fitness", "ymca", "peloton", "planet fitness", "therapy", "pharmacy"]],
  ["amazon", ["amazon prime", "amazon"]],
];

/** A bill's likely category from its name ("other" when nothing matches). Whole words only: "Maxwell" isn't "max". */
export function guessBillCategory(name: string): string {
  const words = (t: string) => ` ${t.toLowerCase().replace(/[^a-z0-9&]+/g, " ").trim()} `;
  const n = words(name);
  return CATEGORY_WORDS.find(([, list]) => list.some((w) => n.includes(words(w))))?.[0] ?? "other";
}

/** Streaming and memberships are subscriptions; the rest are bills. */
export function guessBillKind(category: string): "bill" | "subscription" {
  return category === "streaming" || category === "health" || category === "amazon" ? "subscription" : "bill";
}
