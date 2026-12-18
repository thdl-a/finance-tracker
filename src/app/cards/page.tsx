import Link from "next/link";
import { officialNameUnder } from "@/core/card-names";
import { skipKey } from "@/core/setup-fields";
import { loadSkippedFields } from "@/services/setup";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadRewards, type RewardsData } from "@/services/rewards";
import { loadDrafts, lookupConfigured } from "@/services/rotating-drafts";
import { RotatingGrid } from "./rotating-grid";
import { Promotions } from "./promotions";
import { Button, ButtonLink, Card, Disclosure, Empty, PageHeader } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { Field, MoneyField, TextField } from "@/components/field";
import { updateCardSettingsAction } from "@/app/actions/setup";
import { setRewardsBalanceAction } from "@/app/actions/credit";
import { rewardsValueCents } from "@/core/credit";
import { CATEGORIES, merchantLabel, type CategoryKey } from "@/core/categories";
import { formatDate, today as todayFn } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { PageSkeleton } from "@/components/page-skeleton";
import { CardPanel } from "@/components/card-panel";
import { PayFields } from "@/components/pay-fields";
import { ActivationToggle } from "@/components/activation-toggle";
import { cardFactsFrom, dueSortKey } from "@/core/card-panel";
import { categoryPhrase, splitBestCards, type BestCardRow } from "@/core/rewards";
import { offersOnCard, type ZeroOffer } from "@/core/plan";
import { loadPlan } from "@/services/plan";
import { CapUse, capUseText } from "./cap-use";

export default function CardsPage() {
  return (
    <>
      <PageHeader
        title="Cards & rewards"
        subtitle="Which card to use for what, plus special rates and bonuses."
        actions={
          <>
            <ButtonLink href="/setup?step=cards">Add card</ButtonLink>
            <ButtonLink variant="secondary" href="/cards/lookup">Look up a card</ButtonLink>
          </>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <CardsContent />
      </Suspense>
    </>
  );
}

const label = (k: string) => CATEGORIES[k as CategoryKey] ?? merchantLabel(k);

async function CardsContent() {
  const { db, profile } = await requireProfile();
  const today = todayFn();
  const [data, drafts, skipped, plan] = await Promise.all([loadRewards(db, today), loadDrafts(db), loadSkippedFields(db), loadPlan(db, "paycheck", { today, birthYear: profile.birthYear })]);
  if (data.views.length === 0) {
    return (
      <Empty action={<ButtonLink href="/setup?step=cards">Add your cards</ButtonLink>}>
        No cards yet. Add your cards to see which one to use where.
      </Empty>
    );
  }
  return (
    <div className="grid gap-6">
      <BestCards data={data} />
      <RotatingGrid data={data} drafts={drafts} lookupOk={lookupConfigured()} />
      <Promotions data={data} />
      <YourCards data={data} skipped={skipped} offers={plan.zeroOffers} />
    </div>
  );
}

function BestCards({ data }: { data: RewardsData }) {
  const { rows, exceptions, rest } = splitBestCards(data.bestByCategory);
  const named = (r: BestCardRow) => ({ ...r, name: label(r.category) });
  const short = rest ? [...exceptions.map(named), { category: "rest", name: "Everything else", best: rest.best }] : rows.map(named);
  return (
    <Card title={<span className="block text-balance">Best card to use today ({formatDate(data.today)})</span>}>
      <BestCardTable rows={short} />
      {rest && rest.categories.length > 1 && (
        <Disclosure summary={`See all ${rows.length} categories`} className="mt-3">
          <BestCardTable rows={rows.map(named)} />
        </Disclosure>
      )}
    </Card>
  );
}

type NamedRow = Omit<BestCardRow, "category"> & { category: string; name: string };

/** Why this card, and anything to know: a bonus limit, a bonus to turn on, or a better one that's used up. */
function Why({ best, nudge, spent }: NamedRow) {
  return (
    <>
      {best.note}
      {best.capRemainingCents != null && ` · ${formatMoney(best.capRemainingCents)} left before the bonus limit`}
      {spent && (
        <span className="block text-slate-700 dark:text-slate-300">
          {spent.cardName}&apos;s {formatPct(spent.usedUp.valueRate, 1)} has run out: {capUseText(spent.usedUp, spent.usedUp.backOn)}
        </span>
      )}
      {nudge && (
        <span className="ml-1 text-amber-700 dark:text-amber-400">
          · {nudge.cardName}: {nudge.note}
        </span>
      )}
    </>
  );
}

function BestCardTable({ rows }: { rows: NamedRow[] }) {
  return (
    <>
      {/* Phones: one row per category, the card and why under it. */}
      <ul className="divide-y divide-slate-100 text-sm sm:hidden dark:divide-slate-800">
        {rows.map((r) => (
          <li key={r.category} className="py-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">{r.name}</span>
              <span className="shrink-0 tabular-nums">{formatPct(r.best.valueRate, 1)}</span>
            </div>
            <p className="font-medium">{r.best.cardName}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              <Why {...r} />
            </p>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500 dark:text-slate-400">
            <tr>
              <th className="w-48 py-2">Category</th>
              <th className="w-72">Use</th>
              <th className="w-16 text-right">Value</th>
              <th className="pl-4">Why / heads-up</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((r) => (
              <tr key={r.category}>
                <td className="py-2">{r.name}</td>
                <td className="font-medium">{r.best.cardName}</td>
                <td className="text-right tabular-nums">{formatPct(r.best.valueRate, 1)}</td>
                <td className="py-2 pl-4 text-xs text-slate-500 dark:text-slate-400">
                  <Why {...r} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function YourCards({ data, skipped, offers }: { data: RewardsData; skipped: ReadonlySet<string>; offers: ZeroOffer[] }) {
  const waiting = data.views.reduce((sum, v) => sum + (v.card.rewardsBalance != null ? rewardsValueCents(v.card.rewardsBalance, v.product?.centsPerPoint ?? 1) : 0), 0);
  return (
    // Each card is its own panel, so they sit on the page rather than inside another box.
    <section aria-labelledby="your-cards">
      <h2 id="your-cards" className="mb-4 text-balance text-lg font-semibold text-slate-900 dark:text-slate-100">
        Your cards
      </h2>
      {waiting > 0 && (
        <p className="mb-2 text-sm">
          Rewards waiting to be used: <strong className="tabular-nums">about {formatMoney(waiting)}</strong>
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {[...data.views]
          .map((v) => ({ v, facts: { ...cardFactsFrom(v.card, v.product, v.balanceCents, v.promotions), limitSkipped: skipped.has(skipKey("card", v.card.id, "limit")) } }))
          .sort((a, b) => dueSortKey(a.facts, data.today).localeCompare(dueSortKey(b.facts, data.today)))
          .map(({ v, facts }) => {
            const name = `${v.account.name} ••${v.card.last4}`;
            return (
              <CardPanel
                key={v.card.id}
                name={name}
                official={officialNameUnder(v)}
                issuer={v.product?.issuer ?? v.account.institution}
                network={v.product?.network}
                facts={facts}
                offers={offersOnCard(offers, v.card.id)}
                today={data.today}
                actions={
                  <ButtonLink variant="secondary" size="sm" href={`/setup?step=cards&edit=${v.card.id}#item-${v.card.id}`} aria-label={`Edit card ${name}`}>
                    Edit
                  </ButtonLink>
                }
                fixHref={(f) => `/setup?step=cards&edit=${v.card.id}&field=${f}#item-${v.card.id}`}
              >
                <div className="grid gap-1 text-sm">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium">Rewards</span>
                    <span className="text-slate-600 dark:text-slate-400">about {formatMoney(data.earnedYtd.get(v.card.id) ?? 0)} earned this year</span>
                    {v.product?.confidence && v.product.confidence !== "verified" && (
                      <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-900 dark:bg-amber-900 dark:text-amber-100" title="These rewards haven't been confirmed with the card company. Check your cardmember agreement.">
                        Not confirmed
                      </span>
                    )}
                  </p>
                  <p className="text-slate-600 dark:text-slate-400">
                    {v.product ? (
                      [
                        `${formatPct(v.product.baseRate)} on everything`,
                        ...v.rules.filter((r) => r.kind !== "rotating").map((r) => (r.kind === "top_category" ? `${formatPct(r.rate)} on your top category` : `${formatPct(r.rate)} ${categoryPhrase(r.category)}`)),
                        v.product.rotating ? `${formatPct(v.product.rotating.rate)} on categories that change each quarter` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    ) : (
                      <>
                        We don&apos;t know this card&apos;s rewards yet.{" "}
                        <Link href="/cards/lookup" className="underline">
                          Find it →
                        </Link>
                      </>
                    )}
                  </p>
                  <QuarterActivation v={v} today={data.today} />
                  <RewardsBalance card={v.card} product={v.product} />
                  <CardSettings card={v.card} />
                </div>
              </CardPanel>
            );
          })}
      </div>
    </section>
  );
}

const QUARTER_MONTHS = ["Jan–Mar", "Apr–Jun", "Jul–Sep", "Oct–Dec"];

/** A rotating card's bonus for this quarter and the next one entered: categories, and whether it's turned on. */
function QuarterActivation({ v, today }: { v: RewardsData["views"][number]; today: string }) {
  const tpl = v.product?.rotating;
  if (!tpl?.requiresActivation) return null;
  const starts = [...new Set(v.rules.filter((r) => r.kind === "rotating" && r.startsOn && r.endsOn && r.endsOn >= today).map((r) => r.startsOn!))].sort().slice(0, 2);
  if (starts.length === 0) {
    return (
      <p className="text-slate-600 dark:text-slate-400">
        This quarter&apos;s 5% categories aren&apos;t entered yet.{" "}
        <a href="#rotating" className="underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          Rotating categories
        </a>
      </p>
    );
  }
  return (
    <div className="grid gap-1.5">
      {starts.map((start) => {
        const rules = v.rules.filter((r) => r.kind === "rotating" && r.startsOn === start);
        const acts = v.promotions.filter((p) => p.kind === "activation" && p.startsOn === start);
        const on = acts.length > 0 && acts.every((p) => p.activated);
        const quarter = QUARTER_MONTHS[Math.floor((Number(start.slice(5, 7)) - 1) / 3)];
        const current = start <= today;
        const use = on && current ? v.capUsage.get(rules[0]?.id) : undefined;
        return (
          <div key={start} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="basis-full">
              <span className="font-medium">
                {formatPct(rules[0]?.rate ?? tpl.rate)} {current ? "this quarter" : `from ${quarter.split("–")[0]}`}
              </span>{" "}
              <span className="text-slate-600 dark:text-slate-400">({quarter}): {rules.map((r) => label(r.category)).join(", ")}</span>
            </span>
            {use && <CapUse use={use} rate={rules[0].rate} className="basis-full" />}
            {!on && tpl.activationUrl && (
              <a href={tpl.activationUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center font-medium text-blue-700 underline pointer-coarse:min-h-11 dark:text-blue-400">
                Activate on {v.product!.issuer}&apos;s site ↗
              </a>
            )}
            <ActivationToggle
              creditCardId={v.card.id}
              startsOn={start}
              activated={on}
              activatedOn={acts[0]?.activatedOn}
              activateBy={rules[0]?.activateBy}
              label={`••${v.card.last4}'s ${quarter} bonus`}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Rewards earned and not yet redeemed, with a form to update the balance. */
function RewardsBalance({ card, product }: { card: RewardsData["views"][number]["card"]; product: RewardsData["views"][number]["product"] }) {
  const cash = !product || product.rewardCurrency === "cash";
  const unit = product?.rewardCurrency === "miles" ? "miles" : "points";
  const bal = card.rewardsBalance;
  const value = bal != null ? rewardsValueCents(bal, product?.centsPerPoint ?? 1) : null;
  const shown =
    bal == null
      ? "not entered"
      : cash
        ? formatMoney(bal)
        : `${bal.toLocaleString("en-US")} ${unit} (about ${formatMoney(value!)})`;
  return (
    <Disclosure
      className="my-1"
      summary={
        <>
          Rewards balance
          <span className="font-normal text-slate-500 dark:text-slate-400">
            {" "}
            ({shown}
            {card.rewardsAsOf ? `, as of ${formatDate(card.rewardsAsOf)}` : ""})
          </span>
        </>
      }
    >
      <ActionForm action={setRewardsBalanceAction} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="cardId" value={card.id} />
        {cash ? (
          <MoneyField label="Cash back balance" name="rewardsCash" defaultValue={bal != null ? (bal / 100).toFixed(2) : ""} hint="In the card's app, under Rewards. Leave empty to clear." />
        ) : (
          <TextField
            label={`${unit === "miles" ? "Miles" : "Points"} balance`}
            name="rewardsBalance"
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            defaultValue={bal ?? ""}
            hint="In the card's app, under Rewards. Leave empty to clear."
          />
        )}
        <Button variant="secondary">Save</Button>
      </ActionForm>
    </Disclosure>
  );
}


function CardSettings({ card }: { card: RewardsData["views"][number]["card"] }) {
  const dollars = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2));
  return (
    <Disclosure
      className="my-1"
      summary={
        <span>
          Edit payment settings
          <span className="font-normal text-slate-500 dark:text-slate-400">
            {" "}
            ({card.payStrategySetting === "auto"
              ? card.payStrategy === "statement_full"
                ? "automatic: you pay the full statement balance"
                : card.payStrategy === "split"
                  ? "automatic: the regular part in full + the 0% part on time"
                  : "automatic: you pay the minimum while 0%"
              : card.payStrategy === "statement_full"
                ? "you pay the full statement balance"
                : "you pay the minimum"}
            {card.dueDay ? `, due on day ${card.dueDay}` : ", no due day"})
          </span>
        </span>
      }
    >
      <ActionForm action={updateCardSettingsAction} className="grid gap-3 sm:grid-cols-3">
        <input type="hidden" name="cardId" value={card.id} />
        <PayFields card={card} />
        <TextField label="Day your statement closes" name="statementDay" type="number" min={1} max={31} defaultValue={card.statementDay ?? ""} />
        <TextField label="Payment due day" name="dueDay" type="number" min={1} max={31} defaultValue={card.dueDay ?? ""} />
        <MoneyField label="Fees on latest statement" name="statementFees" defaultValue={dollars(card.statementFeesCents)} hint="Late or annual fee; added to the minimum due" />
        <Field label="Autopay">
          <input type="checkbox" name="autopay" defaultChecked={card.autopay} className="h-4 w-4 pointer-coarse:my-2.5 pointer-coarse:h-6 pointer-coarse:w-6" />
        </Field>
        <div className="self-end">
          <Button variant="secondary">Save</Button>
        </div>
      </ActionForm>
    </Disclosure>
  );
}
