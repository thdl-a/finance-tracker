import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadRewards, type RewardsData } from "@/services/rewards";
import { loadDrafts, lookupConfigured } from "@/services/rotating-drafts";
import { RotatingGrid } from "./rotating-grid";
import { Promotions } from "./promotions";
import { Button, Card, Empty, PageHeader } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { Field, MoneyField, SelectField, TextField } from "@/components/field";
import { updateCardSettingsAction } from "@/app/actions/setup";
import { CATEGORIES, merchantLabel, type CategoryKey } from "@/core/categories";
import { today as todayFn } from "@/core/dates";
import { statementPayment } from "@/core/statements";
import { StatementDue } from "@/components/statement-due";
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

const label = (k: string) => CATEGORIES[k as CategoryKey] ?? merchantLabel(k);

async function CardsContent() {
  const { db } = await requireProfile();
  const today = todayFn();
  const [data, drafts] = await Promise.all([loadRewards(db, today), loadDrafts(db)]);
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
      <RotatingGrid data={data} drafts={drafts} lookupOk={lookupConfigured()} />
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
            {(() => {
              const pay = statementPayment({ ...v.card, balanceCents: v.balanceCents, today: data.today });
              return pay ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  <StatementDue p={pay} autopay={v.card.autopay} />
                </p>
              ) : null;
            })()}
            <CardSettings card={v.card} />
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

function CardSettings({ card }: { card: RewardsData["views"][number]["card"] }) {
  const dollars = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2));
  return (
    <details className="my-1">
      <summary className="cursor-pointer text-xs text-slate-500">
        Payment settings: {card.payStrategy === "statement_full" ? "pays statement in full" : card.payStrategy === "minimum" ? "pays the minimum" : "not set"}
        {card.dueDay ? ` · due day ${card.dueDay}` : " · no due day"}
      </summary>
      <ActionForm action={updateCardSettingsAction} className="mt-2 grid gap-3 sm:grid-cols-3">
        <input type="hidden" name="cardId" value={card.id} />
        <SelectField
          label="I usually pay"
          name="payStrategy"
          defaultValue={card.payStrategy ?? ""}
          options={[["", "Not set"], ["statement_full", "Statement balance in full"], ["minimum", "Minimum payment due"]]}
        />
        <TextField label="Statement closes on day" name="statementDay" type="number" min={1} max={31} defaultValue={card.statementDay ?? ""} />
        <TextField label="Payment due day" name="dueDay" type="number" min={1} max={31} defaultValue={card.dueDay ?? ""} />
        <MoneyField label="Fees on latest statement" name="statementFees" defaultValue={dollars(card.statementFeesCents)} hint="Late or annual fee; added to the minimum due" />
        <Field label="Autopay">
          <input type="checkbox" name="autopay" defaultChecked={card.autopay} className="h-4 w-4" />
        </Field>
        <div className="self-end">
          <Button variant="secondary">Save</Button>
        </div>
      </ActionForm>
    </details>
  );
}
