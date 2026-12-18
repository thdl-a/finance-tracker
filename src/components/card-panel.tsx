import Link from "next/link";
import type { ReactNode } from "react";
import { cardFlags, isPaid, nextPayment, promoPayoffAdvice, specialRateLines, utilizationOf, type CardFacts, type Tone } from "@/core/card-panel";
import { formatDate, formatMonth, type ISODate } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { payoffIsNext, zeroAdvice, type ZeroOffer } from "@/core/plan";
import { cardAge } from "@/core/annual-fee";
import { cx } from "./ui";

const NETWORK: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", store: "Store card" };

const CHIP: Record<Tone, string> = {
  neutral: "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  good: "border-green-300 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-950 dark:text-green-300",
  warn: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200",
  bad: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200",
};

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-1.5">
      <dt className="text-slate-600 dark:text-slate-400">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

/**
 * One credit card at a glance, like the card company's own account page: balance against the limit,
 * the next payment, rate, special rates and yearly fee, with status labels on top.
 */
export function CardPanel({
  id,
  name,
  official,
  issuer,
  network,
  facts,
  offers = [],
  today,
  actions,
  fixHref,
  children,
}: {
  /** The anchor id, so Edit links can scroll to it. */
  id?: string;
  name: string;
  /** The card's official name, shown under a nickname. */
  official?: string;
  issuer?: string | null;
  network?: string | null;
  facts: CardFacts;
  /** The plan's 0% offers on this card: shown in the plan's words, so this page gives the same advice. */
  offers?: ZeroOffer[];
  today: ISODate;
  /** Buttons in the top-right corner (Edit). */
  actions?: ReactNode;
  /** Where a "missing information" label leads: the edit form, with that field. */
  fixHref?: (field: string) => string;
  /** Extra lines under the details (rewards, settings) on pages that need them. */
  children?: ReactNode;
}) {
  const util = utilizationOf(facts);
  const pct = util == null ? null : Math.round(util * 100);
  const pay = nextPayment(facts, today);
  const flags = cardFlags(facts, today);
  const specials = specialRateLines(facts, today);
  const advice = promoPayoffAdvice(facts, today).filter((a) => !offers.some((z) => z.endsOn === a.endsOn));
  const bar = util == null ? "" : util >= 0.5 ? "bg-rose-500" : util >= 0.3 ? "bg-amber-500" : "bg-blue-600 dark:bg-blue-500";
  const fee = facts.annualFeeCents;
  const feeMonth = facts.annualFeeMonth ?? (facts.openedOn ? Number(facts.openedOn.slice(5, 7)) : null);

  return (
    <article id={id} aria-label={name} className="flex scroll-mt-4 flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-balance text-lg font-semibold leading-tight">{name}</h3>
          {official && <p className="text-sm text-slate-700 dark:text-slate-300">{official}</p>}
          {(issuer || network) && <p className="text-sm text-slate-600 dark:text-slate-400">{[issuer, network ? NETWORK[network] : null].filter(Boolean).join(" · ")}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </header>

      {flags.length > 0 && (
        <ul className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Status">
          {flags.map((f) => (
            <li key={f.text}>
              {f.fixField && fixHref ? (
                <Link href={fixHref(f.fixField)} className={cx("inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-medium underline-offset-2 hover:underline pointer-coarse:min-h-11", CHIP[f.tone])}>
                  {f.text}
                </Link>
              ) : (
                <span className={cx("inline-block rounded-full border px-2.5 py-0.5 text-sm", CHIP[f.tone])}>{f.text}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <p>
            <span className="text-2xl font-semibold tabular-nums">{formatMoney(Math.max(0, facts.balanceCents))}</span>{" "}
            <span className="text-sm text-slate-600 dark:text-slate-400">owed</span>
          </p>
          {facts.creditLimitCents != null && (
            <p className="text-sm text-slate-600 dark:text-slate-400">
              <span className="tabular-nums">{formatMoney(facts.creditLimitCents)}</span> limit
            </p>
          )}
        </div>
        {pct != null && (
          <>
            <div
              role="progressbar"
              aria-label="Share of the limit used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, pct)}
              className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
            >
              <div className={cx("h-full rounded-full", bar)} style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {pct}% used{pct >= 30 ? " · under 30% is better for your credit score" : ""}
            </p>
          </>
        )}
      </div>

      <dl className="mt-3 divide-y divide-slate-100 text-sm dark:divide-slate-800">
        <Line label="Next payment">
          {pay == null ? (
            <span className="text-slate-600 dark:text-slate-400">Add a due day to see it</span>
          ) : "nothingDue" in pay ? (
            <span className="font-normal">{pay.nothingDue}</span>
          ) : isPaid(pay) ? (
            <span className="text-green-800 dark:text-green-300">
              Paid ✓ <span className="tabular-nums">{formatMoney(pay.paidCents ?? 0)}</span> for {formatDate(pay.dueDate)}
            </span>
          ) : (
            <>
              {pay.amountCents != null ? <span className="tabular-nums">{formatMoney(pay.amountCents)}</span> : "Statement balance"} by {formatDate(pay.dueDate)}
              <span className="block text-xs font-normal text-slate-600 dark:text-slate-400">
                {pay.amountCents != null ? pay.detail : `you pay in full${pay.extraCents ? ` + ${formatMoney(pay.extraCents)} extra` : ""}`}
                {facts.autopay ? " · autopay" : ""}
              </span>
            </>
          )}
        </Line>
        {offers.map((z) => (
          <div key={z.debtId} className="py-1.5">
            <dt className="sr-only">Payoff before the 0% ends</dt>
            <dd className={cx("rounded-lg border px-3 py-2 text-sm text-pretty", z.shortCents > 0 ? CHIP.bad : z.waiting || payoffIsNext(z) ? CHIP.warn : CHIP.neutral)}>
              <span className="font-medium">Your plan{z.name !== z.cardName ? ` for ${z.name.replace(`${z.cardName} – `, "the ")}` : ""}:</span> {zeroAdvice(z)}
            </dd>
          </div>
        ))}
        {advice.map((a, i) => (
          <div key={`${i}-${a.endsOn}-${a.balanceCents}`} className="py-1.5">
            <dt className="sr-only">Payoff before the special rate ends</dt>
            <dd className={cx("rounded-lg border px-3 py-2 text-sm", a.onTrack ? CHIP.good : CHIP.warn)}>
            {a.onTrack ? "✓ On track: " : "Suggested: "}
            pay <strong className="tabular-nums">{formatMoney(a.monthlyCents)}</strong> a month on this card to clear{" "}
            <span className="tabular-nums">{formatMoney(a.balanceCents)}</span> by {formatDate(a.payoffBy)} ({a.payments} payment{a.payments === 1 ? "" : "s"} left
            {a.payoffBy < a.endsOn && <>; the {a.label.toLowerCase()} ends {formatDate(a.endsOn)}</>})
            {a.regularCents > 0 && (
              <>
                {" "}
                · payments go to the <span className="tabular-nums">{formatMoney(a.regularCents)}</span> at the regular rate first
              </>
            )}
            {!a.onTrack && pay && "dueDate" in pay && pay.amountCents != null && (
              <>
                {" "}
                · that&apos;s <span className="tabular-nums">{formatMoney(a.monthlyCents - pay.amountCents - (pay.paidCents ?? 0))}</span> more than your next payment
              </>
            )}
            .
            </dd>
          </div>
        ))}
        <Line label="Interest rate">{`${formatPct(facts.apr)}${facts.aprEstimated ? " (assumed)" : ""}`}</Line>
        {specials.map((s) => (
          <Line key={s} label="Special rate">
            {s}
          </Line>
        ))}
        <Line label="Yearly fee">
          {fee ? `${formatMoney(fee)}${feeMonth ? ` in ${formatMonth(`2000-${String(feeMonth).padStart(2, "0")}`).split(" ")[0]}` : ""}` : "None"}
        </Line>
        {facts.openedOn && <Line label="Opened">{`${formatMonth(facts.openedOn)} (${cardAge(facts.openedOn, today)})`}</Line>}
      </dl>

      {children && <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">{children}</div>}
    </article>
  );
}
