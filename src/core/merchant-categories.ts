/** A category for a purchase from its merchant or bank description, for imports that don't carry one (most checking accounts). */
import { containsWord, guessBillCategory } from "./bills";
import type { CategoryKey } from "./categories";

/** Words in a description that give away the category. Checked in this order: "Uber Eats" is dining before "Uber" is transit. */
const MERCHANT_WORDS: [CategoryKey, string[]][] = [
  ["p2p", ["zelle", "venmo", "cash app", "square cash", "apple cash"]],
  ["cash", ["atm", "cash withdrawal", "atm withdrawal"]],
  ["dining", ["uber eats", "doordash", "grubhub", "postmates", "starbucks", "dunkin", "mcdonald", "mcdonalds", "chipotle", "chick-fil-a", "wendy", "wendys", "burger king", "taco bell", "panera", "domino", "dominos", "pizza", "subway", "five guys", "shake shack", "sweetgreen", "panda express", "restaurant", "cafe", "coffee", "grill", "diner", "sushi", "bakery", "bar & grill"]],
  ["groceries", ["kroger", "aldi", "trader joe", "trader joes", "whole foods", "safeway", "publix", "wegmans", "heb", "h-e-b", "food lion", "giant eagle", "stop & shop", "shoprite", "meijer", "sprouts", "harris teeter", "winco", "hy-vee", "albertsons", "market basket", "lidl", "grocery", "groceries", "supermarket", "instacart"]],
  ["wholesale", ["costco", "sams club", "sam's club", "bjs", "bj's"]],
  ["gas", ["shell", "exxon", "exxonmobil", "mobil", "chevron", "bp", "sunoco", "wawa", "speedway", "citgo", "valero", "circle k", "quiktrip", "racetrac", "sheetz", "7-eleven", "arco", "marathon", "fuel", "gas station"]],
  ["transit", ["uber", "lyft", "parking", "parkmobile", "toll", "e-zpass", "ezpass", "mta", "metro", "transit", "amtrak"]],
  ["drugstore", ["cvs", "walgreens", "rite aid", "duane reade", "pharmacy"]],
  ["amazon", ["amazon", "amzn"]],
  ["home_improvement", ["home depot", "lowes", "lowe's", "menards", "ace hardware"]],
  ["online_shopping", ["ebay", "etsy", "temu", "shein", "wayfair"]],
  ["entertainment", ["ticketmaster", "cinema", "amc", "regal", "steam", "playstation", "xbox", "nintendo"]],
  ["travel", ["airbnb", "expedia", "marriott", "hilton", "hyatt", "delta air", "united air", "american air", "southwest", "jetblue", "spirit air", "airline", "hotel"]],
  ["paypal", ["paypal"]],
];

/** Lowercase, with `*` and runs of spaces turned into single spaces ("DOORDASH*CHIPOTLE" → "doordash chipotle"). */
const clean = (t: string) => t.toLowerCase().replace(/[*]+/g, " ").replace(/\s+/g, " ").trim();

/** The likely category of a purchase from its description or merchant; "other" when nothing matches. */
export function guessMerchantCategory(text: string): CategoryKey {
  const t = clean(text);
  if (!t) return "other";
  for (const [category, words] of MERCHANT_WORDS) if (words.some((w) => containsWord(t, w))) return category;
  // Subscriptions and utilities paid by debit (Netflix, an electric bill) use the bill words.
  return guessBillCategory(t) as CategoryKey;
}

/** The key a merchant's own rules are saved under: the merchant name, lowercased with spaces collapsed. */
export const merchantKey = (merchant: string | null | undefined) => clean(merchant ?? "");
