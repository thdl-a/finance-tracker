/**
 * A setup step in wizard mode: add a record a few questions at a time.
 *
 * URL: `/setup?step=<step>` (start, or "Add another?"), `&screen=1` (a new record's first screen),
 * `&item=<id>&screen=<n>` (a record's next screen), `&item=<id>&done=1` (finished). The first screen
 * adds the record and later screens update it, so nothing typed is lost between screens.
 */
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { saveWizardPromotionAction, saveWizardScreenAction } from "@/app/actions/setup";
import { PromotionFields } from "@/app/cards/promo-fields";
import { ActionForm } from "@/components/action-form";
import { Button, ButtonLink, Card, Disclosure } from "@/components/ui";
import { today } from "@/core/dates";
import { recordNameOf, skipKey, type FieldContext, type FieldKind, type FieldRecords } from "@/core/setup-fields";
import { iraContributions } from "@/db/schema";
import { requireProfile } from "@/server/profile-context";
import {
  accountValues,
  cardValues,
  goalValues,
  housingValues,
  incomeValues,
  loanValues,
  recurringValues,
  retirementValues,
  type FormValues,
} from "@/server/setup-form-values";
import { loadHousing } from "@/services/housing";
import type { Overview } from "@/services/overview";
import { loadSkippedFields } from "@/services/setup";
import type { SetupProgress } from "@/services/setup-progress";
import { wizardInput } from "./inputs";
import { controlsFor, nextAfter, NOUN, SCREENS, screenFields, screensOf, STEP_OF, stepUrl } from "./flow";
import { HousingGuessNote, WhenMode } from "../housing-guess";
import { suggestHousing } from "../housing-suggestion";
import { SavedNote } from "./saved-note";
import { WizardScreen, type ScreenQuestion } from "./screen";

export interface WizardParams {
  item?: number;
  screen?: number;
  done?: boolean;
  /** Just saved the screen before: say so. */
  saved?: boolean;
}

type AnyRecord = FieldRecords[FieldKind];

/** The record and its current form values, or undefined when it isn't there. */
async function findRecord(kind: FieldKind, id: number, o: Overview): Promise<{ record: AnyRecord; values: FormValues } | undefined> {
  switch (kind) {
    case "housing": {
      const { db } = await requireProfile();
      const h = await loadHousing(db);
      if (!h || h.row.id !== id) return undefined;
      return { record: h.row, values: housingValues(h.row, o.accounts.find((a) => a.id === h.row.homeValueAccountId)?.balanceCents) };
    }
    case "account": {
      const r = o.bankAccounts.find((x) => x.id === id);
      return r && { record: r, values: accountValues(r) };
    }
    case "income": {
      const r = o.income.find((x) => x.id === id);
      return r && { record: r, values: incomeValues(r) };
    }
    case "card": {
      const r = o.cards.find((x) => x.id === id);
      return r && { record: r, values: cardValues(r) };
    }
    case "loan": {
      const r = o.loans.find((x) => x.id === id);
      return r && { record: r, values: loanValues(r) };
    }
    case "retirement": {
      const r = o.retirement.find((x) => x.accountId === id);
      return r && { record: r, values: retirementValues(r) };
    }
    case "recurring": {
      const r = o.recurring.find((x) => x.id === id);
      return r && { record: r, values: recurringValues(r) };
    }
    case "goal": {
      const r = o.goals.find((x) => x.id === id);
      return r && { record: r, values: goalValues(r) };
    }
  }
}

/** "Continue to Loans →", or at the end of quick setup "See your plan →". */
function ContinueLink({ kind, progress, prefix = "Continue to" }: { kind: FieldKind; progress: SetupProgress; prefix?: string }) {
  const next = nextAfter(STEP_OF[kind], progress);
  return (
    <ButtonLink size="lg" href={next.href} className="w-full sm:w-auto">
      {next.plan ? "See your plan" : `${prefix} ${next.title}`} →
    </ButtonLink>
  );
}

export async function WizardStep({ kind, o, progress, params }: { kind: FieldKind; o: Overview; progress: SetupProgress; params: WizardParams }) {
  const step = STEP_OF[kind];
  const ctx: FieldContext = { cardAccountIds: new Set(o.cards.map((c) => c.accountId)) };
  const count = progress.counts[step];

  // Housing is one record: its wizard always works on it.
  let itemId = params.item;
  if (kind === "housing" && itemId == null && count > 0) {
    const { db } = await requireProfile();
    itemId = (await loadHousing(db))?.row.id;
  }
  const found = itemId != null ? await findRecord(kind, itemId, o) : undefined;

  if (params.item != null && !found) {
    return (
      <Card className="max-w-2xl">
        <p className="text-base">That {NOUN[kind]} isn&apos;t there anymore.</p>
        <div className="mt-3">
          <ButtonLink href={stepUrl(step, { screen: 1 })}>Add a {NOUN[kind]}</ButtonLink>
        </div>
      </Card>
    );
  }

  // The start of a step that already has something: ask before adding another.
  if (params.screen == null && !params.done && count > 0 && kind !== "housing") return <AddAnother kind={kind} progress={progress} />;
  if (params.screen == null && !params.done && kind === "housing" && found) return <Finished kind={kind} found={found} progress={progress} />;

  const screens = screensOf(kind, found?.record, ctx, progress.quick);
  const requested = params.screen ?? 1;
  // A screen with nothing that applies is passed over; past the last one, the record is done.
  const screen = found ? screens.find((n) => n >= requested) : 1;
  if (params.done || screen == null) return <Finished kind={kind} found={found!} progress={progress} />;

  const idx = screens.indexOf(screen);
  const prev = screens[idx - 1];
  const info = SCREENS[kind][screen];
  const title = kind === "housing" ? info.title : `${count > 0 && !found ? `Another ${NOUN[kind]}` : found ? recordNameOf(kind, found.record as never) : `Your ${NOUN[kind]}`} · ${info.title}`;
  const backHref = prev != null ? stepUrl(step, { item: itemId, screen: prev }) : count > 0 && kind !== "housing" ? stepUrl(step) : undefined;
  const nextHref = `${stepUrl(step)}&item={id}&screen=${screen + 1}`;
  const progressText = found && screens.length > 1 ? `Step ${idx + 1} of ${screens.length}` : undefined;

  const savedName = params.saved && found ? recordNameOf(kind, found.record as never) : undefined;
  if (kind === "card" && screen === 5 && found) {
    return <SpecialRateScreen savedName={savedName} card={found.record as FieldRecords["card"]} title={title} progressText={progressText} backHref={backHref} nextHref={nextHref.replace("{id}", String(itemId))} />;
  }

  const { db } = await requireProfile();
  const skipped = found ? await loadSkippedFields(db) : new Set<string>();
  let fields = screenFields(kind, screen, found?.record, ctx);
  // "Put in so far this year" is recorded once; after that it's on the Retirement page.
  if (kind === "retirement" && found) {
    const year = Number(today().slice(0, 4));
    const has = await db.select({ id: iraContributions.id }).from(iraContributions).where(and(eq(iraContributions.accountId, itemId!), eq(iraContributions.taxYear, year))).limit(1);
    if (has.length) fields = fields.filter((f) => f.field !== "contributedThisYear");
  }

  // Not answered yet, but there's a rent bill or a mortgage: start from that. The amounts go along, so
  // saving updates the bill that's already there rather than replacing it.
  const guess = kind === "housing" && !found ? suggestHousing(o) : null;
  const guessed = guess ? Object.fromEntries(Object.entries(guess.values).filter(([k, v]) => k !== "mode" && v)) as Record<string, string> : {};

  const names: string[] = Object.keys(guessed);
  const questions: ScreenQuestion[] = [];
  for (const f of fields) {
    const input = wizardInput(kind, f, found?.values ?? guess?.values ?? {}, o, found?.record);
    names.push(...input.names);
    if (input.node == null) continue;
    // A note instead of an input (nothing to save) gets no Add later / Skip.
    const { canLater, canSkip } = input.names.length ? controlsFor(kind, f) : { canLater: false, canSkip: false };
    questions.push({
      field: f.field,
      label: f.label,
      node: input.node,
      canLater,
      canSkip,
      skipped: !!found && skipped.has(skipKey(kind, itemId!, f.field)),
      where: f.where,
    });
  }

  const hidden: Record<string, string> = { __kind: kind, __fields: names.join(","), __next: nextHref };
  if (itemId != null) hidden.id = String(itemId);
  return (
    <WizardScreen
      key={`${kind}-${itemId ?? "new"}-${screen}`}
      action={saveWizardScreenAction}
      heading={title}
      progress={progressText}
      need={info.need}
      hidden={hidden}
      questions={questions}
      backHref={backHref}
      canAllLater={found != null}
      saveLabel={found || kind === "housing" ? "Save & continue" : `Add ${NOUN[kind]} & continue`}
      savedName={savedName}
    >
      {guess && (
        <>
          <WhenMode mode={guess.mode} values={guessed} />
          <HousingGuessNote guess={guess} save="Save & continue" />
        </>
      )}
    </WizardScreen>
  );
}

/** A card's special-rate screen: most cards have none, so "No" is one tap; "Yes" opens the form. */
function SpecialRateScreen({ card, title, progressText, backHref, nextHref, savedName }: { card: FieldRecords["card"]; title: string; progressText?: string; backHref?: string; nextHref: string; savedName?: string }) {
  return (
    <Card className="max-w-2xl">
      <SavedNote name={savedName} />
      <div className="mb-4">
        {progressText && <p className="text-sm font-medium text-slate-600 dark:text-slate-400">{progressText}</p>}
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="mt-1 text-base text-slate-700 dark:text-slate-300">Is part of this card&apos;s balance on a 0% or other special offer, like a balance transfer or store financing?</p>
      </div>
      <Disclosure summary="Yes, add it">
        <ActionForm action={saveWizardPromotionAction} className="grid gap-3 sm:grid-cols-3">
          <input type="hidden" name="__next" value={nextHref} />
          <PromotionFields cards={[{ id: card.id, name: `${card.account.name} ••${card.last4}` }]} />
          <div className="sm:col-span-3">
            <Button>Add special rate & continue</Button>
          </div>
        </ActionForm>
      </Disclosure>
      <div className="mt-5 flex flex-col-reverse gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        {backHref ? (
          <ButtonLink variant="secondary" href={backHref}>
            ← Back
          </ButtonLink>
        ) : (
          <span />
        )}
        <ButtonLink size="lg" href={nextHref} className="w-full sm:w-auto">
          No special rate, continue →
        </ButtonLink>
      </div>
    </Card>
  );
}

/** "✓ Added", what's still to add for it, then add another or move on. */
function Finished({ kind, found, progress }: { kind: FieldKind; found: { record: AnyRecord }; progress: SetupProgress }) {
  const step = STEP_OF[kind];
  const name = recordNameOf(kind, found.record as never);
  const id = kind === "retirement" ? (found.record as FieldRecords["retirement"]).accountId : found.record.id;
  const later = progress.stillToAdd.filter((x) => x.kind === kind && x.id === id);
  return (
    <Card className="max-w-2xl">
      <p role="status" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
        <span aria-hidden className="text-green-700 dark:text-green-400">✓</span> {name} is saved.
      </p>
      {later.length > 0 ? (
        <div className="mt-3">
          <p className="text-sm text-slate-700 dark:text-slate-300">Still to add later — you&apos;ll find these on the Review step:</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {later.map((x) => (
              <li key={x.field}>
                <Link href={x.href} className="inline-flex rounded-full border border-amber-400 px-2.5 py-0.5 text-sm text-amber-900 underline-offset-2 hover:underline dark:border-amber-600 dark:text-amber-200">
                  {x.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Everything for it is filled in.</p>
      )}
      <div className="mt-5 flex flex-col gap-2 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        {kind === "housing" ? (
          <ButtonLink variant="secondary" href={stepUrl(step, { item: id, screen: 1 })}>
            Change your housing
          </ButtonLink>
        ) : (
          <ButtonLink variant="secondary" href={stepUrl(step, { screen: 1 })}>
            ＋ Add another {NOUN[kind]}
          </ButtonLink>
        )}
        <ContinueLink kind={kind} progress={progress} />
      </div>
    </Card>
  );
}

/** The start of a step that already has records: add another, or move on. */
function AddAnother({ kind, progress }: { kind: FieldKind; progress: SetupProgress }) {
  return (
    <Card className="max-w-2xl">
      <p className="text-lg font-semibold text-slate-900 dark:text-slate-100">Do you have another {NOUN[kind]} to add?</p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <ButtonLink variant="secondary" href={stepUrl(STEP_OF[kind], { screen: 1 })}>
          ＋ Yes, add another
        </ButtonLink>
        <ContinueLink kind={kind} progress={progress} prefix="No, continue to" />
      </div>
    </Card>
  );
}
