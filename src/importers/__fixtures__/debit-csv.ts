/**
 * A made-up TD Bank checking export covering whole months, for the Debit spending tests (unit and e2e).
 * Per month: groceries (steady), gas (rising), food delivery (swings), a card payment, a paycheck and an
 * ATM withdrawal. The second month has a one-off TV. One purchase lands in `partial` (the current month).
 */
const GAS = [9_000, 9_500, 12_000, 15_000, 16_000, 17_000];
const DELIVERY = [12_000, 29_000, 18_000, 15_000, 26_000, 14_000];

const usd = (cents: number) => (cents / 100).toFixed(2);
const us = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;

/** `scale` shrinks every purchase (the demo profile spends mostly on cards); pay and card payments stay as they are. */
export function debitCsv(months: string[], partial?: string, scale = 1): string {
  const rows: [string, string, string, number | null, number | null][] = [];
  months.forEach((m, i) => {
    rows.push([`${m}-01`, "DEBIT CARD PURCHASE", "KROGER #412 CINCINNATI OH", 22_000 + i * 500, null]);
    rows.push([`${m}-05`, "DEBIT CARD PURCHASE", "WAWA 8812", GAS[i % GAS.length], null]);
    rows.push([`${m}-09`, "DEBIT CARD PURCHASE", "DOORDASH*CHIPOTLE", DELIVERY[i % DELIVERY.length], null]);
    rows.push([`${m}-15`, "ACH DEBIT", "CHASE CREDIT CRD AUTOPAY", 50_000, null]);
    rows.push([`${m}-15`, "ACH DEPOSIT", "ACME WIDGETS PAYROLL", null, 240_000]);
    rows.push([`${m}-18`, "DEBIT CARD PURCHASE", "STARBUCKS STORE 1234", 1_800, null]);
    rows.push([`${m}-24`, "ATM", "ATM WITHDRAWAL 1234 MAIN ST", 6_000, null]);
    rows.push([`${m}-28`, "DEBIT CARD PURCHASE", "KROGER #412 CINCINNATI OH", 22_000, null]);
    if (i === 1) {
      rows.push([`${m}-12`, "DEBIT CARD PURCHASE", "BEST BUY 00123", 64_000, null]);
      rows.push([`${m}-13`, "DEBIT CARD PURCHASE", "PARTY CITY 55", 3_000, null]);
    }
  });
  if (scale !== 1) for (const r of rows) if (r[3] != null && !/AUTOPAY/.test(r[2])) r[3] = Math.round(r[3] * scale);
  if (partial) rows.push([`${partial}-02`, "DEBIT CARD PURCHASE", "KROGER #412 CINCINNATI OH", 90_000, null]);
  const lines = rows.sort((a, b) => a[0].localeCompare(b[0])).map(([d, type, desc, debit, credit]) => [us(d), type, desc, "", debit == null ? "" : usd(debit), credit == null ? "" : usd(credit), "1000.00"].join(","));
  return ["Date,Transaction Type,Description,Check Number,Debit,Credit,Balance", ...lines].join("\n") + "\n";
}
