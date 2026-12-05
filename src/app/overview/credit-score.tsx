import { addCreditScoreAction, deleteCreditScoreAction } from "@/app/actions/credit";
import { ActionForm } from "@/components/action-form";
import { DateField } from "@/components/date-field";
import { SelectField, TextField } from "@/components/field";
import { Button, Card, Disclosure } from "@/components/ui";
import { DeleteForm } from "@/components/undo-toast";
import { formatDate, today } from "@/core/dates";
import type { DB } from "@/db/client";
import { loadCreditScores } from "@/services/credit";

const BUREAU: Record<string, string> = { equifax: "Equifax", experian: "Experian", transunion: "TransUnion", other: "Other" };
const MODEL: Record<string, string> = { fico: "FICO", vantage: "VantageScore", other: "Other" };
const TONE: Record<string, string> = {
  poor: "text-rose-700 dark:text-rose-400",
  fair: "text-amber-700 dark:text-amber-400",
  good: "text-slate-900 dark:text-slate-100",
  very_good: "text-green-700 dark:text-green-400",
  exceptional: "text-green-700 dark:text-green-400",
};

const where = (r: { bureau: string | null; model: string | null; source: string | null }) =>
  [r.model ? MODEL[r.model] : null, r.bureau ? BUREAU[r.bureau] : null, r.source].filter(Boolean).join(" · ");

/** Latest credit score, its range and change, past scores, and a form to add one. */
export async function CreditScore({ db }: { db: DB }) {
  const { rows, trend } = await loadCreditScores(db);
  const year = Number(today().slice(0, 4));
  return (
    <Card title="Credit score">
      {trend ? (
        <div className="mb-3">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className="text-3xl font-semibold tabular-nums">{trend.latest.score}</span>
            <span className={`font-medium ${TONE[trend.band]}`}>{trend.label}</span>
            {trend.change != null && (
              <span className="text-sm text-slate-600 dark:text-slate-400">
                {trend.change === 0 ? "no change" : `${trend.change > 0 ? "up" : "down"} ${Math.abs(trend.change)}`} since {formatDate(trend.previous!.checkedOn)}
              </span>
            )}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Checked {formatDate(trend.latest.checkedOn)}
            {where(trend.latest) ? ` · ${where(trend.latest)}` : ""}. Scores run from 300 to 850; 670 and up is good.
          </p>
        </div>
      ) : (
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
          Many card apps show your score for free (for example Discover, Capital One, Chase and Amex). Add it here every month or two to watch it change.
        </p>
      )}
      {rows.length > 0 && (
        <Disclosure summary={`All scores (${rows.length})`} className="mb-3">
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
                <span>
                  <span className="font-medium tabular-nums">{r.score}</span>
                  <span className="ml-2 text-slate-600 dark:text-slate-400">
                    {formatDate(r.checkedOn)}
                    {where(r) ? ` · ${where(r)}` : ""}
                  </span>
                </span>
                <DeleteForm action={deleteCreditScoreAction} fields={{ id: r.id }} aria-label={`Remove the score from ${formatDate(r.checkedOn)}`}>
                  Remove
                </DeleteForm>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      <Disclosure summary={trend ? "Add a newer score" : "Add your score"} open={!trend}>
        <ActionForm action={addCreditScoreAction} resetOnSuccess className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <TextField label="Score" name="score" type="number" min={300} max={850} inputMode="numeric" required />
            <DateField label="Date checked" name="checkedOn" defaultValue={today()} fromYear={year - 5} toYear={year} required />
            <SelectField
              label="Score type"
              name="model"
              options={[["", "Not sure"], ["fico", "FICO"], ["vantage", "VantageScore"], ["other", "Other"]]}
              hint="Usually named next to the score"
            />
            <SelectField label="Credit bureau" name="bureau" options={[["", "Not sure"], ["equifax", "Equifax"], ["experian", "Experian"], ["transunion", "TransUnion"], ["other", "Other"]]} />
            <TextField label="Where you checked (optional)" name="source" placeholder="e.g. Discover Scorecard" maxLength={80} />
          </div>
          <div>
            <Button variant="secondary">Save score</Button>
          </div>
        </ActionForm>
      </Disclosure>
    </Card>
  );
}
