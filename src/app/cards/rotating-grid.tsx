import { addQuarterAction, approveQuarterDraftAction, dismissQuarterDraftAction } from "@/app/actions/rewards";
import { ActivationToggle } from "@/components/activation-toggle";
import { ActionForm } from "@/components/action-form";
import { Button, Card, cx, Disclosure, Input } from "@/components/ui";
import { CATEGORIES, merchantLabel, type CategoryKey } from "@/core/categories";
import { daysBetween, formatDate, quarterOf } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { quarterBounds } from "@/catalog/rotating";
import { rotatingPrograms, type RewardsData } from "@/services/rewards";
import { draftKey, LOOKAHEAD_DAYS, type DraftRecord } from "@/services/rotating-drafts";
import { AutoLookup } from "./auto-lookup";
import { CapUse } from "./cap-use";

const label = (k: string) => CATEGORIES[k as CategoryKey] ?? merchantLabel(k);
const QUARTER_MONTHS = ["Jan–Mar", "Apr–Jun", "Jul–Sep", "Oct–Dec"];
const short = (iso: string) => formatDate(iso, { year: false });

type Col = { year: number; quarter: number; start: string; end: string };

/** This year's four quarters, plus next year's Q1 once we're in Q4. */
function columns(today: string): Col[] {
  const q = quarterOf(today);
  const cols: Col[] = [1, 2, 3, 4].map((n) => quarterBounds(q.year, n));
  if (q.quarter === 4) cols.push(quarterBounds(q.year + 1, 1));
  return cols;
}

export function RotatingGrid({ data, drafts, lookupOk }: { data: RewardsData; drafts: Map<string, DraftRecord>; lookupOk: boolean }) {
  const programs = rotatingPrograms(data);
  if (programs.length === 0) return null;
  const today = data.today;
  const cols = columns(today);
  const isCurrent = (c: Col) => c.start <= today && today <= c.end;
  const nowCols = cols.filter(isCurrent);
  const otherCols = cols.filter((c) => !isCurrent(c));
  const table = (list: Col[]) => <GridTable cols={list} programs={programs} today={today} drafts={drafts} lookupOk={lookupOk} />;

  return (
    <Card title="Rotating categories" id="rotating">
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
        <strong className="font-semibold text-slate-800 dark:text-slate-200">To activate:</strong> turn on each quarter&apos;s bonus on your card company&apos;s website or app, then press{" "}
        <em>I activated it</em> below (you can undo it). Categories come from the app&apos;s quarterly calendar
        {lookupOk ? ", and are looked up automatically about a month before each quarter (you approve before they're used)" : ""}.
      </p>
      {nowCols.length > 0 ? table(nowCols) : null}
      {otherCols.length > 0 && (
        <Disclosure summary="Other quarters" className="mt-3" open={nowCols.length === 0}>
          {table(otherCols)}
        </Disclosure>
      )}
    </Card>
  );
}

function GridTable({
  cols,
  programs,
  today,
  drafts,
  lookupOk,
}: {
  cols: Col[];
  programs: ReturnType<typeof rotatingPrograms>;
  today: string;
  drafts: Map<string, DraftRecord>;
  lookupOk: boolean;
}) {
  return (
    <div className="sm:overflow-x-auto">
      {/* Phones: one card after another, its quarters stacked under it; wider screens: a table to scroll. */}
      <table className={cx("w-full border-separate border-spacing-1 text-sm max-sm:block sm:table-fixed", cols.length > 1 ? "sm:min-w-[56rem]" : "sm:min-w-[28rem]")}>
        <thead className="max-sm:hidden">
          <tr className="text-left text-xs text-slate-500 dark:text-slate-400">
            <th className="w-44 px-2">Card</th>
            {cols.map((c) => {
              const current = c.start <= today && today <= c.end;
              return (
                <th key={c.start} className={cx("rounded px-2 py-1", current && "bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100")}>
                  {QUARTER_MONTHS[c.quarter - 1]} {c.year}
                  {current && <span className="block font-normal normal-case">now</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {programs.map(({ product, cards }) => {
            const tpl = product.rotating!;
            return (
              <tr key={product.id} className="align-top max-sm:mb-4 max-sm:block">
                <td className="px-2 py-2 max-sm:block max-sm:px-0">
                  <p className="font-medium">{product.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {formatPct(tpl.rate)}
                    {tpl.capCents ? ` on ${formatMoney(tpl.capCents)}/${tpl.capPeriod}` : ""}
                    {tpl.requiresActivation ? (tpl.activationRetroactive === false ? " · turn on the bonus before spending" : " · turn on the bonus each quarter") : ""}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{cards.map((v) => `••${v.card.last4}`).join(", ")}</p>
                  {tpl.requiresActivation && tpl.activationUrl && (
                    <a href={tpl.activationUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center text-xs font-medium text-blue-700 underline pointer-coarse:min-h-11 pointer-coarse:text-sm dark:text-blue-400">
                      Activate on {product.issuer}&apos;s site ↗
                    </a>
                  )}
                </td>
                {cols.map((c) => (
                  <QuarterCell key={c.start} col={c} alone={cols.length === 1} today={today} productId={product.id} cards={cards} drafts={drafts} lookupOk={lookupOk} />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function QuarterCell({
  col,
  alone,
  today,
  productId,
  cards,
  drafts,
  lookupOk,
}: {
  col: Col;
  /** The only quarter in the table: no box of its own. */
  alone?: boolean;
  today: string;
  productId: number;
  cards: RewardsData["views"];
  drafts: Map<string, DraftRecord>;
  lookupOk: boolean;
}) {
  const past = col.end < today;
  const current = col.start <= today && today <= col.end;
  const rules = cards[0].rules.filter((r) => r.kind === "rotating" && r.startsOn === col.start);
  const cellCls = cx(
    "p-2 max-sm:mt-2 max-sm:block max-sm:before:mb-1 max-sm:before:block max-sm:before:text-xs max-sm:before:font-semibold max-sm:before:content-[attr(data-label)]",
    alone ? "max-sm:px-0" : cx("rounded border", current ? "border-slate-400 dark:border-slate-500" : "border-slate-200 dark:border-slate-800"),
    past && "opacity-60",
  );
  // Phones show the table as stacked rows, so each quarter names itself.
  const phoneLabel = `${QUARTER_MONTHS[col.quarter - 1]} ${col.year}${current ? " · now" : ""}`;

  if (rules.length === 0) {
    if (past) return <td className={cellCls} data-quarter={col.start} data-current={current || undefined} data-label={phoneLabel}><span className="text-xs text-slate-500 dark:text-slate-400">—</span></td>;
    const rec = drafts.get(draftKey(productId, col.year, col.quarter));
    const soon = current || daysBetween(today, col.start) <= LOOKAHEAD_DAYS;
    return (
      <td className={cellCls} data-quarter={col.start} data-current={current || undefined} data-label={phoneLabel}>
        {rec?.status === "found" ? (
          <DraftReview productId={productId} col={col} rec={rec} />
        ) : (
          <>
            <p className="text-xs text-slate-500 dark:text-slate-400">{soon ? "Not entered yet" : "Usually announced about a month before"}</p>
            {lookupOk && (soon || rec) && (
              <AutoLookup productId={productId} year={col.year} quarter={col.quarter} auto={soon} lastStatus={rec} />
            )}
          </>
        )}
        <Disclosure summary="Enter manually" className="mt-1">
          <QuarterForm productId={productId} col={col} />
        </Disclosure>
      </td>
    );
  }

  const r0 = rules[0];
  const isOn = (v: RewardsData["views"][number]) => {
    const acts = v.promotions.filter((p) => p.kind === "activation" && p.startsOn === col.start);
    return acts.length > 0 && acts.every((p) => p.activated);
  };
  const allOn = cards.every(isOn);
  const sourceLabel = r0.source === "catalog" ? "Categories from the card's calendar" : r0.source === "ai" ? "Categories looked up and approved by you" : "Categories you entered";
  return (
    <td className={cellCls} data-quarter={col.start} data-current={current || undefined} data-label={phoneLabel}>
      <ul className="flex flex-wrap gap-1">
        {rules.map((r) => (
          <li key={r.id} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-slate-800">
            {label(r.category)}
          </li>
        ))}
      </ul>
      {!past && !(allOn && r0.activateBy) && (
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          {r0.activationOpensOn && today < r0.activationOpensOn
            ? `You can turn on the bonus from ${short(r0.activationOpensOn)}`
            : r0.activateBy
              ? today > r0.activateBy
                ? `The deadline to turn on the bonus was ${short(r0.activateBy)}`
                : `Turn on the bonus by ${short(r0.activateBy)}`
              : r0.requiresActivation
                ? "Turn on the bonus on your card's website"
                : ""}
          {r0.requiresActivation && !r0.activationRetroactive && " · only counts after you turn it on"}
        </p>
      )}
      {r0.requiresActivation && (
        <div className="mt-1 flex flex-wrap gap-1">
          {cards.map((v) => {
            const acts = v.promotions.filter((p) => p.kind === "activation" && p.startsOn === col.start);
            const on = isOn(v);
            if (past) {
              return (
                <span key={v.card.id} className="text-xs text-slate-500 dark:text-slate-400">
                  ••{v.card.last4} {on ? "✓" : "✗"}
                </span>
              );
            }
            return (
              <ActivationToggle
                key={v.card.id}
                creditCardId={v.card.id}
                startsOn={col.start}
                activated={on}
                activatedOn={acts[0]?.activatedOn}
                activateBy={r0.activateBy}
                label={`••${v.card.last4}'s ${QUARTER_MONTHS[col.quarter - 1]} bonus`}
                compact={`••${v.card.last4}`}
              />
            );
          })}
        </div>
      )}
      {current &&
        cards.map((v) => {
          // Only what's spent once the bonus is on counts toward the limit, so it says nothing before that.
          const use = !r0.requiresActivation || isOn(v) ? v.capUsage.get(r0.id) : undefined;
          return use ? (
            <div key={v.card.id} className="mt-1 flex flex-wrap gap-x-1.5 text-sm">
              {cards.length > 1 && <span>••{v.card.last4}:</span>}
              <CapUse use={use} rate={r0.rate} />
            </div>
          ) : null;
        })}
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400" title={r0.notes ?? undefined}>
        {sourceLabel}
      </p>
    </td>
  );
}

function DraftReview({ productId, col, rec }: { productId: number; col: Col; rec: Extract<DraftRecord, { status: "found" }> }) {
  const d = rec.draft;
  return (
    <div className="grid gap-1">
      <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
        Found, please review ({d.confidence === "verified" ? "from the card company's page" : d.confidence === "likely" ? "from a rewards tracker" : "not confirmed"})
      </p>
      <ActionForm action={approveQuarterDraftAction} className="grid gap-1">
        <input type="hidden" name="productId" value={productId} />
        <input type="hidden" name="year" value={col.year} />
        <input type="hidden" name="quarter" value={col.quarter} />
        {d.categories.map((k, i) => (
          <label key={k} className="flex items-center gap-1 text-xs">
            <input type="checkbox" name="categories" value={k} defaultChecked /> {label(k)}
            {d.categoryLabels[i] && d.categoryLabels[i].toLowerCase() !== label(k).toLowerCase() && (
              <span className="text-slate-500 dark:text-slate-400">({d.categoryLabels[i]})</span>
            )}
          </label>
        ))}
        {d.activateBy && <p className="text-xs text-slate-500 dark:text-slate-400">Turn on the bonus by {short(d.activateBy)}</p>}
        {d.sourceUrl && (
          <a href={d.sourceUrl} target="_blank" rel="noreferrer" className="truncate text-xs underline">
            source
          </a>
        )}
        <div className="flex gap-1">
          <Button variant="secondary" size="sm">
            Approve
          </Button>
        </div>
      </ActionForm>
      <form action={dismissQuarterDraftAction}>
        <input type="hidden" name="productId" value={productId} />
        <input type="hidden" name="year" value={col.year} />
        <input type="hidden" name="quarter" value={col.quarter} />
        <Button variant="ghost" size="sm">Dismiss</Button>
      </form>
    </div>
  );
}

function QuarterForm({ productId, col }: { productId: number; col: Col }) {
  const options = (Object.keys(CATEGORIES) as CategoryKey[]).filter((k) => k !== "other" && k !== "housing" && k !== "insurance");
  return (
    <ActionForm action={addQuarterAction} className="mt-1 grid gap-1">
      <input type="hidden" name="cardProductId" value={productId} />
      <input type="hidden" name="year" value={col.year} />
      <input type="hidden" name="quarter" value={col.quarter} />
      <div className="grid gap-0.5">
        {options.map((k) => (
          <label key={k} className="flex items-center gap-1 text-xs">
            <input type="checkbox" name="categories" value={k} /> {CATEGORIES[k]}
          </label>
        ))}
      </div>
      <label className="text-xs text-slate-500 dark:text-slate-400">
        Turn on the bonus by
        <Input name="activateBy" type="date" min={col.start} max={col.end} className="mt-0.5 w-full px-1 py-0.5 text-xs text-slate-900 dark:text-slate-100" />
      </label>
      <div>
        <Button variant="secondary" size="sm">
          Save
        </Button>
      </div>
    </ActionForm>
  );
}
