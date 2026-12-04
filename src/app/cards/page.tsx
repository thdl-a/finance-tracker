import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadRewards, rotatingPrograms, type RewardsData } from "@/services/rewards";
import { addQuarterAction, promotionProgressAction, toggleActivationAction } from "@/app/actions/rewards";
import { ActionForm } from "@/components/action-form";
import { Button, Card, cx, Empty, Input, PageHeader } from "@/components/ui";
import { CATEGORIES, type CategoryKey } from "@/core/categories";
import { daysBetween, quarterOf, today as todayFn } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";

export default function CardsPage() {
  return (
    <>
      <PageHeader
        title="Cards & rewards"
        subtitle={
          <>
            Which card to use, rotating categories, and promotions.{" "}
            <Link href="/cards/lookup" className="underline">Look up a card</Link> ·{" "}
            <Link href="/setup?step=cards" className="underline">Add a card</Link>
          </>
        }
      />
      <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
        <CardsContent />
      </Suspense>
    </>
  );
}

const label = (k: string) => CATEGORIES[k as CategoryKey] ?? k.replace(/^merchant:/, "").replace(/_/g, " ");

async function CardsContent() {
  const { db } = await requireProfile();
  const today = todayFn();
  const data = await loadRewards(db, today);
  if (data.views.length === 0) {
    return (
      <Empty>
        No cards yet. <Link href="/setup?step=cards" className="underline">Add your cards</Link> to see which one to use where.
      </Empty>
    );
  }
  return (
    <div className="grid gap-6">
      <BestCards data={data} />
      <RotatingCalendar data={data} />
      <Promotions data={data} />
      <YourCards data={data} />
    </div>
  );
}

function BestCards({ data }: { data: RewardsData }) {
  return (
    <Card title={`Best card to use today (${data.today})`}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-slate-500">
            <tr>
              <th className="py-2">Category</th>
              <th>Use</th>
              <th className="text-right">Value</th>
              <th className="pl-4">Why / heads-up</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.bestByCategory.map(({ category, quotes }) => {
              const best = quotes[0];
              const nudge = quotes.find((q) => q.needsActivation);
              if (!best) return null;
              return (
                <tr key={category}>
                  <td className="py-2">{label(category)}</td>
                  <td className="font-medium">{best.cardName}</td>
                  <td className="text-right tabular-nums">{formatPct(best.valueRate, 1)}</td>
                  <td className="pl-4 text-xs text-slate-500">
                    {best.note}
                    {best.capRemainingCents != null && ` · ${formatMoney(best.capRemainingCents)} left in cap`}
                    {nudge && <span className="ml-1 text-amber-700 dark:text-amber-400">· {nudge.cardName}: {nudge.note}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function RotatingCalendar({ data }: { data: RewardsData }) {
  const programs = rotatingPrograms(data);
  if (programs.length === 0) return null;
  const q = quarterOf(data.today);
  const next = quarterOf(`${q.quarter === 4 ? q.year + 1 : q.year}-${String(q.quarter === 4 ? 1 : q.quarter * 3 + 1).padStart(2, "0")}-01`);

  return (
    <Card title="Rotating categories">
      <div className="grid gap-6">
        {programs.map(({ product, cards }) => {
          const tpl = product.rotating!;
          return (
            <div key={product.id} className="grid gap-3">
              <div>
                <p className="font-medium">{product.name}</p>
                <p className="text-xs text-slate-500">
                  {formatPct(tpl.rate)} on quarterly categories{tpl.capCents ? `, up to ${formatMoney(tpl.capCents, "USD")} per ${tpl.capPeriod}` : ""}
                  {tpl.requiresActivation ? " · activation required" : ""}. Categories come from the issuer each quarter — enter them below.
                </p>
              </div>
              {[q, next].map((period) => {
                const quarterRules = cards[0].rules.filter((r) => r.kind === "rotating" && r.startsOn === period.start);
                return (
                  <div key={period.start} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <p className="text-sm font-medium">
                      Q{period.quarter} {period.year}{" "}
                      <span className="font-normal text-slate-500">
                        ({period.start} → {period.end})
                      </span>
                    </p>
                    {quarterRules.length === 0 ? (
                      <QuarterForm productId={product.id} year={period.year} quarter={period.quarter} />
                    ) : (
                      <>
                        <p className="mt-1 text-sm">{quarterRules.map((r) => label(r.category)).join(", ")}</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {cards.map((v) => {
                            const acts = v.promotions.filter((p) => p.kind === "activation" && p.startsOn === period.start);
                            const on = acts.length > 0 && acts.every((p) => p.activated);
                            return (
                              <form key={v.card.id} action={toggleActivationAction}>
                                <input type="hidden" name="creditCardId" value={v.card.id} />
                                <input type="hidden" name="startsOn" value={period.start} />
                                <input type="hidden" name="activated" value={on ? "0" : "1"} />
                                <button
                                  className={cx(
                                    "rounded-full border px-3 py-1 text-xs",
                                    on ? "border-green-600 bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-200" : "border-amber-400 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
                                  )}
                                  title={on ? "Click to mark as not activated" : "Click once you've activated with the issuer"}
                                >
                                  ••{v.card.last4}: {on ? "✓ activated" : "not activated — mark done"}
                                </button>
                              </form>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function QuarterForm({ productId, year, quarter }: { productId: number; year: number; quarter: number }) {
  const options = (Object.keys(CATEGORIES) as CategoryKey[]).filter((k) => k !== "other" && k !== "housing" && k !== "insurance");
  return (
    <ActionForm action={addQuarterAction} className="mt-2 grid gap-2">
      <input type="hidden" name="cardProductId" value={productId} />
      <input type="hidden" name="year" value={year} />
      <input type="hidden" name="quarter" value={quarter} />
      <p className="text-xs text-slate-500">Not entered yet. Tick this quarter&apos;s bonus categories:</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {options.map((k) => (
          <label key={k} className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" name="categories" value={k} /> {CATEGORIES[k]}
          </label>
        ))}
      </div>
      <div>
        <Button variant="secondary">Save Q{quarter} categories</Button>
      </div>
    </ActionForm>
  );
}

function Promotions({ data }: { data: RewardsData }) {
  const rows = data.views.flatMap((v) => v.promotions.filter((p) => p.kind !== "activation").map((p) => ({ v, p })));
  return (
    <Card title="Promotions">
      {rows.length === 0 ? (
        <Empty>No promotions. Add 0% APR, balance transfer or sign-up bonus offers when adding a card.</Empty>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {rows.map(({ v, p }) => {
            const days = p.endsOn ? daysBetween(data.today, p.endsOn) : null;
            return (
              <li key={p.id} className={cx("grid gap-2 py-3", p.completed && "opacity-60")}>
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-medium">{v.engine.name}</span>
                  <span className="text-sm">{p.kind.replace("_", " ")}</span>
                  {p.promoApr != null && <span className="text-sm text-slate-500">{formatPct(p.promoApr)} APR</span>}
                  {p.endsOn && (
                    <span className={cx("ml-auto text-xs", days != null && days <= 60 && !p.completed ? "font-medium text-amber-700 dark:text-amber-400" : "text-slate-500")}>
                      {days != null && days >= 0 ? `ends in ${days} days (${p.endsOn})` : `ended ${p.endsOn}`}
                    </span>
                  )}
                </div>
                {p.kind === "signup_bonus" && p.spendTargetCents ? (
                  <form action={promotionProgressAction} className="flex flex-wrap items-center gap-2 text-sm">
                    <input type="hidden" name="id" value={p.id} />
                    <div className="h-2 w-40 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                      <div className="h-full bg-green-600" style={{ width: `${Math.min(100, ((p.spendProgressCents ?? 0) / p.spendTargetCents) * 100)}%` }} />
                    </div>
                    <span className="text-xs text-slate-500">
                      {formatMoney(p.spendProgressCents ?? 0)} of {formatMoney(p.spendTargetCents)}
                    </span>
                    <Input name="spent" defaultValue={((p.spendProgressCents ?? 0) / 100).toFixed(2)} className="w-28" aria-label="Spent so far" />
                    <label className="flex items-center gap-1 text-xs">
                      <input type="checkbox" name="completed" defaultChecked={p.completed} /> earned
                    </label>
                    <Button variant="secondary">Update</Button>
                  </form>
                ) : (
                  p.kind !== "signup_bonus" &&
                  v.balanceCents > 0 && (
                    <p className="text-xs text-slate-500">{formatMoney(v.balanceCents)} balance — pay it off before the promo ends to avoid {formatPct(v.card.apr)} APR.</p>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function YourCards({ data }: { data: RewardsData }) {
  return (
    <Card title="Your cards">
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {data.views.map((v) => (
          <li key={v.card.id} className="py-3 text-sm">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-medium">{v.engine.name}</span>
              {v.product?.confidence && v.product.confidence !== "verified" && (
                <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-900 dark:bg-amber-900 dark:text-amber-100" title="Terms not confirmed against the issuer — check your cardmember agreement">
                  terms {v.product.confidence}
                </span>
              )}
              <span className="ml-auto text-xs text-slate-500">est. rewards this year {formatMoney(data.earnedYtd.get(v.card.id) ?? 0)}</span>
            </div>
            <p className="text-xs text-slate-500">
              {v.product
                ? [
                    `${formatPct(v.product.baseRate)} base`,
                    ...v.rules.filter((r) => r.kind !== "rotating").map((r) => (r.kind === "top_category" ? `${formatPct(r.rate)} top category` : `${formatPct(r.rate)} ${label(r.category)}`)),
                    v.product.rotating ? `${formatPct(v.product.rotating.rate)} rotating` : null,
                    v.product.annualFeeCents ? `${formatMoney(v.product.annualFeeCents)}/yr fee` : "no annual fee",
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "No catalog product linked — rewards unknown."}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
