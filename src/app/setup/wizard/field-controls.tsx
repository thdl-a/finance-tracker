"use client";

import { useId, useState, type ReactNode } from "react";
import { cx } from "@/components/ui";

type Choice = "add" | "later" | "skip";

/**
 * One wizard question: the input, and under it "Add later" and (when it can not apply) "Skip".
 * Choosing either greys the input out and leaves it out of the save (a disabled fieldset submits
 * nothing and isn't validated), and tells the server which it was. "Undo" brings the input back.
 */
export function WizardField({
  field,
  label,
  canLater,
  canSkip,
  where,
  initial,
  children,
}: {
  /** "skip": skipped before; undoing it un-skips it when the screen is saved. */
  initial?: "skip";
  field: string;
  /** Read out with the buttons ("Add later", described by "Interest rate (APR)"). */
  label: string;
  canLater: boolean;
  canSkip: boolean;
  /** Where to find it, shown on request. */
  where?: string;
  children: ReactNode;
}) {
  const [choice, setChoice] = useState<Choice>(initial ?? "add");
  const parked = choice !== "add";
  const unskip = initial === "skip" && choice !== "skip";
  const describedBy = useId();
  const link = "rounded px-1 -mx-1 text-sm font-medium text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-slate-400 dark:hover:text-slate-100";
  return (
    <div className="grid gap-1.5" data-wizard-field={field}>
      <fieldset disabled={parked} className={cx("contents", parked && "[&_*]:opacity-60")}>
        {children}
      </fieldset>
      {choice === "later" && <input type="hidden" name="__later" value={field} />}
      {choice === "skip" && initial !== "skip" && <input type="hidden" name="__skip" value={field} />}
      {choice === "skip" && initial === "skip" && <input type="hidden" name="__later" value={field} />}
      {unskip && <input type="hidden" name="__unskip" value={field} />}
      <span id={describedBy} className="sr-only">
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {parked ? (
          <>
            <span className="inline-flex items-center rounded-full border border-amber-400 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-600 dark:text-amber-300">
              {choice === "later" ? "Adding later" : "Skipped: doesn't apply"}
            </span>
            <button type="button" className={link} onClick={() => setChoice("add")} aria-describedby={describedBy}>
              Undo
            </button>
          </>
        ) : (
          <>
            {canLater && (
              <button type="button" className={link} onClick={() => setChoice("later")} aria-describedby={describedBy}>
                Add later
              </button>
            )}
            {canSkip && (
              <button type="button" className={link} onClick={() => setChoice("skip")} aria-describedby={describedBy}>
                Skip
              </button>
            )}
          </>
        )}
        {where && (
          <details className="text-sm text-slate-600 dark:text-slate-400">
            <summary className="cursor-pointer list-none underline-offset-2 hover:underline [&::-webkit-details-marker]:hidden">Where do I find this?</summary>
            <p className="mt-1">{where}.</p>
          </details>
        )}
      </div>
    </div>
  );
}
