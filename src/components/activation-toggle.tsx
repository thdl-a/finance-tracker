import { setActivationAction } from "@/app/actions/rewards";
import { formatDate } from "@/core/dates";
import { isLateActivation } from "@/core/rewards";
import { cx } from "./ui";
import { DeleteForm } from "./undo-toast";

const short = (iso: string) => formatDate(iso, { year: false });

/**
 * A rotating quarter's activation on one card: "I activated it" when it isn't, else "✓ Activated <date>"
 * with a way to take it back (asks first). Marked after the deadline (`activateBy`), it says so instead of ✓. Each change shows a message with Undo.
 */
export function ActivationToggle({
  creditCardId,
  startsOn,
  activated,
  activatedOn,
  activateBy,
  label,
  compact,
}: {
  creditCardId: number;
  startsOn: string;
  activated: boolean;
  activatedOn?: string | null;
  /** The card company's deadline for this quarter. */
  activateBy?: string | null;
  /** e.g. "••0119's Oct–Dec bonus". */
  label: string;
  /** Short wording for tight spaces (the quarter grid). */
  compact?: string;
}) {
  const fields = { creditCardId, startsOn, label, activated: activated ? "0" : "1" };
  if (!activated) {
    return (
      <DeleteForm action={setActivationAction} fields={fields} variant="primary" size="sm" aria-label={`I activated ${label}`}>
        {compact ? `${compact}: I activated it` : "I activated it"}
      </DeleteForm>
    );
  }
  const late = isLateActivation(activatedOn, activateBy);
  const what = `${compact ? `${compact} activated` : "Activated"}${activatedOn ? ` ${short(activatedOn)}` : ""}`;
  return (
    <span className={cx("inline-flex flex-wrap items-center gap-1 text-sm", late ? "text-amber-800 dark:text-amber-300" : "text-green-800 dark:text-green-300")}>
      {late ? `${what}: late, the deadline was ${short(activateBy!)}. Ask your card company if the bonus still counts.` : `✓ ${what}`}
      <DeleteForm
        action={setActivationAction}
        fields={fields}
        variant="ghost"
        size="sm"
        confirm={`Mark ${label} as not activated? Only do this if you haven't turned it on with the card company.`}
        aria-label={`Mark ${label} as not activated`}
      >
        Not activated?
      </DeleteForm>
    </span>
  );
}
