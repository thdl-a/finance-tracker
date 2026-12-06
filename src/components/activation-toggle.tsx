import { setActivationAction } from "@/app/actions/rewards";
import { DeleteForm } from "./undo-toast";

const short = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * A rotating quarter's activation on one card: "I activated it" when it isn't, else "✓ Activated <date>"
 * with a way to take it back (asks first). Each change shows a message with Undo.
 */
export function ActivationToggle({
  creditCardId,
  startsOn,
  activated,
  activatedOn,
  label,
  compact,
}: {
  creditCardId: number;
  startsOn: string;
  activated: boolean;
  activatedOn?: string | null;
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
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-sm text-green-800 dark:text-green-300">
      ✓ {compact ? `${compact} activated` : "Activated"}
      {activatedOn ? ` ${short(activatedOn)}` : ""}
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
