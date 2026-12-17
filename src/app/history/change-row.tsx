"use client";

import { useState, useTransition } from "react";
import { FOCUS_RING } from "@/components/button-styles";
import { Chevron, cx } from "@/components/ui";
import { batchDetailsAction } from "./actions";
import type { ChangeItem } from "./describe";
import { RevertButton } from "./revert-button";

export interface HistoryEntry {
  id: number;
  label: string;
  /** "8:45 PM" */
  time: string;
  count: number;
  /** Balance updates: the date they're for and the first few balances. */
  hint: { date: string; text: string } | null;
  undone: boolean;
}

/** One History entry: tap it to see what changed, or undo it. */
export function ChangeRow({ entry: e }: { entry: HistoryEntry }) {
  const [details, setDetails] = useState<Awaited<ReturnType<typeof batchDetailsAction>>>();
  const [failed, setFailed] = useState(false);
  const [loading, start] = useTransition();

  function load() {
    if (details || loading) return;
    setFailed(false);
    start(async () => {
      try {
        setDetails(await batchDetailsAction(e.id));
      } catch {
        setFailed(true);
      }
    });
  }

  // An entry called "Undo: …" is put back with Redo; undoing a "Redo: …" is an Undo again.
  const isUndo = e.label.startsWith("Undo: ");
  // Its name for the button, with the date when several entries read the same ("Updated 11 balances, for Nov 17, 2026").
  const change = e.label.replace(/^(Undo|Redo): /, "") + (e.hint ? `, for ${e.hint.date}` : "");
  return (
    <li className="flex items-start gap-3 py-2">
      <details className="group min-w-0 flex-1" onToggle={(ev) => ev.currentTarget.open && load()}>
        <summary className={cx("-ml-2 flex cursor-pointer list-none items-start gap-2 rounded-lg px-2 py-1 hover:bg-slate-50 pointer-coarse:min-h-11 dark:hover:bg-slate-800/60 [&::-webkit-details-marker]:hidden", FOCUS_RING)}>
          <Chevron className="mt-1 text-slate-500 group-open:rotate-90 dark:text-slate-400" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className={cx("block", e.undone ? "text-slate-600 line-through dark:text-slate-400" : "font-medium")}>{e.label}</span>
            <span className="block text-sm text-slate-600 dark:text-slate-400">
              {e.time} · {e.count} item{e.count === 1 ? "" : "s"}
              {e.undone && " · undone"}
            </span>
            {e.hint && (
              <span className="block text-sm text-slate-600 dark:text-slate-400">
                For {e.hint.date}: {e.hint.text}
              </span>
            )}
          </span>
        </summary>
        <div className="mb-2 mt-1 pl-6" aria-live="polite">
          {failed ? (
            <p className="text-sm text-rose-700 dark:text-rose-300">
              Couldn&apos;t load this.{" "}
              <button type="button" onClick={load} className="font-medium underline pointer-coarse:min-h-11">
                Try again
              </button>
            </p>
          ) : details === undefined ? (
            <p className="text-sm text-slate-600 dark:text-slate-400">Loading…</p>
          ) : (
            <Details items={details?.items ?? []} more={details?.more ?? 0} />
          )}
        </div>
      </details>
      {!e.undone && <RevertButton batchId={e.id} label={isUndo ? "Redo" : "Undo"} change={change} />}
    </li>
  );
}

function Details({ items, more }: { items: ChangeItem[]; more: number }) {
  if (items.length === 0) return <p className="text-sm text-slate-600 dark:text-slate-400">Nothing was left to change.</p>;
  return (
    <>
      <ul className="grid gap-3 text-sm">
        {items.map((item, i) => (
          <li key={i}>
            <p className="[overflow-wrap:anywhere]">
              <span className="font-medium">{item.name}</span>
              <span className="text-slate-600 dark:text-slate-400">
                {" "}
                · {item.kind === item.name ? "" : `${item.kind} `}
                {item.action}
              </span>
            </p>
            {item.lines.length > 0 && (
              <dl className="mt-0.5 grid gap-x-4 gap-y-0.5 sm:grid-cols-[auto_1fr]">
                {item.lines.map((l) => (
                  <div key={l.label} className="flex flex-wrap gap-x-2 sm:contents">
                    <dt className="text-slate-600 dark:text-slate-400">{l.label}</dt>
                    <dd className="tabular-nums [overflow-wrap:anywhere]">
                      {item.action === "changed" ? (
                        <>
                          <span className="sr-only">from </span>
                          <span className="text-slate-600 dark:text-slate-400">{l.before ?? "Not set"}</span>
                          <span aria-hidden className="mx-1.5 text-slate-500 dark:text-slate-400">
                            →
                          </span>
                          <span className="sr-only"> to </span>
                          <span className="font-medium">{l.after ?? "Not set"}</span>
                        </>
                      ) : (
                        (l.after ?? l.before)
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
      {more > 0 && (
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">
          And {more} more item{more === 1 ? "" : "s"}.
        </p>
      )}
    </>
  );
}
