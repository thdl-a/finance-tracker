import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadRewards, type RewardsData } from "@/services/rewards";
import { loadDrafts, lookupConfigured } from "@/services/rotating-drafts";
import { RotatingGrid } from "./rotating-grid";
import { Promotions } from "./promotions";
import { Button, ButtonLink, Card, Disclosure, Empty, PageHeader } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { Field, MoneyField, SelectField, TextField } from "@/components/field";
import { updateCardSettingsAction } from "@/app/actions/setup";
import { CATEGORIES, merchantLabel, type CategoryKey } from "@/core/categories";
import { formatDate, today as todayFn } from "@/core/dates";
import { statementPayment } from "@/core/statements";
import { StatementDue } from "@/components/statement-due";
import { formatMoney, formatPct } from "@/core/money";
import { PageSkeleton } from "@/components/page-skeleton";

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
  const { db } = await requireProfile();
  const today = todayFn();
  const [data, drafts] = await Promise.all([loadRewards(db, today), loadDrafts(db)]);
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
      <YourCards data={data} />
    </div>
  );
}

function BestCards({ data }: { data: RewardsData }) {
  return (
    <Card title={`Best card to use today (${formatDate(data.today)})`}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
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
                  <td className="pl-4 text-xs text-slate-500 dark:text-slate-400">
                    {best.note}
                    {best.capRemainingCents != null && ` · ${formatMoney(best.capRemainingCents)} left before the bonus limit`}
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

function YourCards({ data }: { data: RewardsData }) {
  return (
    <Card title="Your cards">
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {data.views.map((v) => (
          <li key={v.card.id} className="py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{v.engine.name}</span>
              {v.product?.confidence && v.product.confidence !== "verified" && (
                <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-900 dark:bg-amber-900 dark:text-amber-100" title="These rewards haven't been confirmed with the card company. Check your cardmember agreement.">
                  Rewards not confirmed
                </span>
              )}
              <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">est. rewards this year {formatMoney(data.earnedYtd.get(v.card.id) ?? 0)}</span>
              <ButtonLink variant="secondary" size="sm" href={`/setup?step=cards&edit=${v.card.id}`} aria-label={`Edit card ${v.engine.name}`}>
                Edit card
              </ButtonLink>
            </div>
            {(() => {
              const pay = statementPayment({ ...v.card, balanceCents: v.balanceCents, today: data.today });
              return pay ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  <StatementDue p={pay} autopay={v.card.autopay} />
                </p>
              ) : null;
            })()}
            <CardSettings card={v.card} />
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {v.product
                ? [
                    `${formatPct(v.product.baseRate)} on everything`,
                    ...v.rules.filter((r) => r.kind !== "rotating").map((r) => (r.kind === "top_category" ? `${formatPct(r.rate)} on your top category` : `${formatPct(r.rate)} ${label(r.category)}`)),
                    v.product.rotating ? `${formatPct(v.product.rotating.rate)} rotating 5%` : null,
                    v.product.annualFeeCents ? `${formatMoney(v.product.annualFeeCents)}/yr fee` : "no annual fee",
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : (
                    <>
                      We don&apos;t know this card&apos;s rewards yet.{" "}
                      <Link href="/cards/lookup" className="underline">Find it →</Link>
                    </>
                  )}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function CardSettings({ card }: { card: RewardsData["views"][number]["card"] }) {
  const dollars = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2));
  return (
    <Disclosure
      className="my-1"
      summary={
        <>
          Edit payment settings
          <span className="font-normal text-slate-500 dark:text-slate-400">
            {" "}
            ({card.payStrategy === "statement_full" ? "you pay the full statement balance" : card.payStrategy === "minimum" ? "you pay the minimum" : "not set"}
            {card.dueDay ? `, due on day ${card.dueDay}` : ", no due day"})
          </span>
        </>
      }
    >
      <ActionForm action={updateCardSettingsAction} className="grid gap-3 sm:grid-cols-3">
        <input type="hidden" name="cardId" value={card.id} />
        <SelectField
          label="I usually pay"
          name="payStrategy"
          defaultValue={card.payStrategy ?? ""}
          options={[["", "Not set"], ["statement_full", "The full statement balance"], ["minimum", "The minimum payment"]]}
        />
        <TextField label="Day your statement closes" name="statementDay" type="number" min={1} max={31} defaultValue={card.statementDay ?? ""} />
        <TextField label="Payment due day" name="dueDay" type="number" min={1} max={31} defaultValue={card.dueDay ?? ""} />
        <MoneyField label="Fees on latest statement" name="statementFees" defaultValue={dollars(card.statementFeesCents)} hint="Late or annual fee; added to the minimum due" />
        <Field label="Autopay">
          <input type="checkbox" name="autopay" defaultChecked={card.autopay} className="h-4 w-4" />
        </Field>
        <div className="self-end">
          <Button variant="secondary">Save</Button>
        </div>
      </ActionForm>
    </Disclosure>
  );
}
