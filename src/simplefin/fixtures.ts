/**
 * Fictional SimpleFIN accounts for tests and the e2e suite, in the wire format SimpleFIN Bridge
 * sends (protocol v1, as it answers by default). Sign conventions follow the protocol and what the
 * demo showed: positive amount = money INTO the account; a credit card that owes money has a
 * NEGATIVE balance, a purchase on it is negative and a payment to it positive.
 *
 * Everything here is made up: names, institutions, ids and amounts.
 */
import type { WireAccount } from "./fake-server";

const at = (iso: string) => Date.parse(iso) / 1000;

/** The fixtures' transactions all fall in [start, end): November 2026 (end is exclusive). */
export const FIXTURE_RANGE = { start: at("2026-11-01T00:00:00Z"), end: at("2026-12-01T00:00:00Z") };

const org = { domain: "bank.example", name: "Example Community Bank", "sfin-url": "https://beta-bridge.simplefin.org/simplefin" };

export const FIXTURE_IDS = {
  checking: "ACT-test-checking-01",
  card: "ACT-test-card-01",
  retirement: "ACT-test-401k-01",
  euro: "ACT-test-eur-01",
} as const;

/** Fresh copies on every call, so a test can change them freely. */
export function fixtureAccounts(): WireAccount[] {
  return [
    {
      org: { ...org },
      id: FIXTURE_IDS.checking,
      name: "Everyday Checking",
      currency: "USD",
      balance: "2450.17",
      "available-balance": "2400.17",
      "balance-date": at("2026-11-30T15:00:00Z"),
      transactions: [
        // Posted at exactly midnight UTC: must stay on 2026-11-03 in every time zone.
        { id: "T1001", posted: at("2026-11-03T00:00:00Z"), amount: "1850.00", description: "ACME WIDGETS PAYROLL" },
        {
          id: "T1002",
          posted: at("2026-11-05T12:00:00Z"),
          transacted_at: at("2026-11-04T12:00:00Z"),
          amount: "-64.20",
          description: "GREENLEAF MARKET #0421",
          payee: "Greenleaf Market",
          memo: "GREENLEAF MARKET #0421 SPRINGFIELD",
        },
        { id: "T1003", posted: at("2026-11-20T00:00:00Z"), amount: "-250.00", description: "Online Transfer to Rewards Card" },
      ],
    },
    {
      org: { ...org },
      id: FIXTURE_IDS.card,
      name: "Rewards Card",
      currency: "USD",
      balance: "-512.34",
      "available-balance": "4487.66",
      "balance-date": at("2026-11-30T15:00:00Z"),
      transactions: [
        // Same id as a checking transaction: ids are unique only within an account.
        { id: "T1001", posted: at("2026-11-06T00:00:00Z"), transacted_at: at("2026-11-05T00:00:00Z"), amount: "-42.10", description: "CORNER BISTRO" },
        { id: "T2002", posted: at("2026-11-10T00:00:00Z"), amount: "15.00", description: "REFUND OUTDOOR GEAR CO" },
        { id: "T2003", posted: at("2026-11-21T00:00:00Z"), amount: "250.00", description: "AUTOMATIC PAYMENT - THANK YOU" },
        { id: "T2004", posted: 0, transacted_at: at("2026-11-29T00:00:00Z"), amount: "-9.99", description: "STREAMFLIX SUBSCRIPTION", pending: true },
      ],
    },
    {
      org: { ...org },
      id: FIXTURE_IDS.retirement,
      name: "Workplace 401(k)",
      currency: "USD",
      balance: "48210.55",
      "balance-date": at("2026-11-29T23:00:00Z"),
      transactions: [],
    },
    {
      org: { ...org, name: "Example Euro Bank", domain: "eurobank.example" },
      id: FIXTURE_IDS.euro,
      name: "Travel Euro Account",
      currency: "EUR",
      balance: "300.00",
      "balance-date": at("2026-11-30T15:00:00Z"),
      transactions: [{ id: "T4001", posted: at("2026-11-12T00:00:00Z"), amount: "-20.00", description: "CAFE EXAMPLE" }],
    },
  ];
}
