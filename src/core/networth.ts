/** Net worth, balances from snapshots, credit utilization. */
import { addDays, addMonths, type ISODate } from "./dates";

export interface Snapshot {
  accountId: number;
  asOf: ISODate;
  balanceCents: number;
  id?: number;
}

export interface AccountLike {
  id: number;
  isLiability: boolean;
}

/** Latest snapshot per account on or before `asOf` (defaults to all time). */
export function latestBalances(snapshots: Snapshot[], asOf?: ISODate): Map<number, Snapshot> {
  const latest = new Map<number, Snapshot>();
  for (const s of snapshots) {
    if (asOf && s.asOf > asOf) continue;
    const cur = latest.get(s.accountId);
    if (!cur || s.asOf > cur.asOf || (s.asOf === cur.asOf && (s.id ?? 0) > (cur.id ?? 0))) latest.set(s.accountId, s);
  }
  return latest;
}

export function netWorth(accounts: AccountLike[], snapshots: Snapshot[], asOf?: ISODate) {
  const latest = latestBalances(snapshots, asOf);
  let assets = 0;
  let liabilities = 0;
  for (const a of accounts) {
    const bal = latest.get(a.id)?.balanceCents ?? 0;
    if (a.isLiability) liabilities += bal;
    else assets += bal;
  }
  return { assetsCents: assets, liabilitiesCents: liabilities, netWorthCents: assets - liabilities };
}

/** Net worth at each of the given dates, carrying the latest known balance forward. */
export function netWorthSeries(accounts: AccountLike[], snapshots: Snapshot[], dates: ISODate[]) {
  return dates.map((d) => ({ date: d, ...netWorth(accounts, snapshots, d) }));
}

/**
 * One point per month-end (the current month ends today) for up to `maxMonths` months,
 * starting no earlier than the first snapshot.
 */
export function monthlyNetWorth(accounts: AccountLike[], snapshots: Snapshot[], today: ISODate, maxMonths = 24) {
  if (snapshots.length === 0) return [];
  const first = snapshots.reduce((m, s) => (s.asOf < m ? s.asOf : m), snapshots[0].asOf);
  const thisMonth = `${today.slice(0, 7)}-01`;
  const dates: ISODate[] = [];
  for (let i = maxMonths - 1; i >= 0; i--) {
    const start = addMonths(thisMonth, -i);
    const end = i === 0 ? today : addDays(addMonths(start, 1), -1);
    if (end >= first) dates.push(end);
  }
  return netWorthSeries(accounts, snapshots, dates).map((p) => ({
    date: p.date,
    netWorthCents: p.netWorthCents,
    debtCents: p.liabilitiesCents,
  }));
}

export interface CardBalance {
  id: number;
  balanceCents: number;
  /** null = not added yet. */
  creditLimitCents: number | null;
}

/**
 * Share of credit limits in use. Cards whose limit isn't added yet are left out of the overall figure
 * (counting their balance with no limit would overstate it); `cardsWithoutLimit` says how many.
 */
export function utilization(cards: CardBalance[]) {
  const known = cards.filter((c): c is CardBalance & { creditLimitCents: number } => c.creditLimitCents != null);
  const perCard = known.map((c) => ({
    id: c.id,
    utilization: c.creditLimitCents > 0 ? c.balanceCents / c.creditLimitCents : 0,
  }));
  const totalBal = known.reduce((s, c) => s + Math.max(0, c.balanceCents), 0);
  const totalLimit = known.reduce((s, c) => s + c.creditLimitCents, 0);
  return {
    perCard,
    overall: totalLimit > 0 ? totalBal / totalLimit : 0,
    totalBalanceCents: totalBal,
    totalLimitCents: totalLimit,
    cardsWithoutLimit: cards.length - known.length,
  };
}
