import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { Button, ButtonLink, Card } from "@/components/ui";
import { WizardField } from "./field-controls";
import { SavedNote } from "./saved-note";

/** A wizard save returns only on a problem; on success it moves to the next screen. */
type WizardState = { error?: string; ok?: string; fields?: string[] } | undefined;

export interface ScreenQuestion {
  field: string;
  label: string;
  node: ReactNode;
  canLater: boolean;
  canSkip: boolean;
  /** Skipped before ("doesn't apply"): shown as skipped, with Undo. */
  skipped: boolean;
  where?: string;
}

/**
 * One wizard screen: a few questions in one column, then Back · Add these later · Save & continue.
 * Saving goes through `saveWizardScreenAction` (or the special-rate action), which sends the form to
 * the next screen.
 */
export function WizardScreen({
  action,
  heading,
  progress,
  need,
  hidden,
  questions,
  backHref,
  canAllLater,
  saveLabel = "Save & continue",
  savedName,
  children,
}: {
  /** Just saved the screen before: "✓ <name> saved." */
  savedName?: string;
  action: (state: WizardState, fd: FormData) => Promise<WizardState>;
  heading: string;
  /** e.g. "2 of 4" */
  progress?: string;
  need?: string;
  /** Hidden form fields (kind, id, which fields, next screen). */
  hidden: Record<string, string>;
  questions: ScreenQuestion[];
  backHref?: string;
  /** "Add these later": the record exists and this screen can be left as it is. */
  canAllLater: boolean;
  saveLabel?: string;
  /** Extra content instead of (or after) the questions. */
  children?: ReactNode;
}) {
  return (
    <Card className="max-w-2xl">
      <SavedNote name={savedName} />
      <div className="mb-5">
        {progress && <p className="text-sm font-medium text-slate-600 dark:text-slate-400">{progress}</p>}
        <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{heading}</h3>
        {need && <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">You&apos;ll need: {need}</p>}
      </div>
      <ActionForm action={action} className="grid gap-5">
        {Object.entries(hidden).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        {questions.map((q) =>
          q.canLater || q.canSkip || q.skipped ? (
            <WizardField key={q.field} field={q.field} label={q.label} canLater={q.canLater} canSkip={q.canSkip} where={q.where} initial={q.skipped ? "skip" : undefined}>
              {q.node}
            </WizardField>
          ) : (
            <div key={q.field} className="grid gap-1.5" data-wizard-field={q.field}>
              {q.node}
            </div>
          ),
        )}
        {children}
        <div className="flex flex-col-reverse gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          {backHref ? (
            <ButtonLink variant="secondary" href={backHref}>
              ← Back
            </ButtonLink>
          ) : (
            <span />
          )}
          {/* Save comes first in the markup so Enter in a field saves (Enter presses the first submit button). */}
          <div className="flex flex-col gap-2 sm:flex-row-reverse sm:items-center">
            <Button size="lg" className="w-full sm:w-auto">
              {saveLabel}
            </Button>
            {canAllLater && (
              <Button variant="ghost" name="__allLater" value="1" formNoValidate>
                Add these later
              </Button>
            )}
          </div>
        </div>
      </ActionForm>
    </Card>
  );
}
