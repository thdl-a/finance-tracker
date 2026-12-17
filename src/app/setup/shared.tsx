import Link from "next/link";
import type { ReactNode } from "react";
import { deleteRecordAction } from "@/app/actions/setup";
import { Button, ButtonLink, Empty } from "@/components/ui";
import { DeleteForm } from "@/components/undo-toast";
import { FREQUENCY_OPTIONS } from "@/components/field";
import { formatMoney, formatPct } from "@/core/money";
import type { FieldKind } from "@/core/setup-fields";
import type { Overview } from "@/services/overview";
import type { SetupProgress } from "@/services/setup-progress";

export const grid = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3";
export const FREQ_LABEL: Record<string, string> = Object.fromEntries(FREQUENCY_OPTIONS);
export const LOAN_TYPE_LABEL: Record<string, string> = { student: "Student loan", auto: "Car loan", mortgage: "Mortgage", personal: "Personal loan", other: "Other loan" };
export const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  checking: "Checking",
  savings: "Savings",
  hysa: "High-yield savings",
  brokerage: "Investment account",
  hsa: "Health savings account (HSA)",
  asset: "Car, home or other",
};
export const KIND_LABEL: Record<string, string> = { subscription: "Subscription", bill: "Bill" };

/** Money, or `missing` (e.g. "no amount yet") when it isn't added yet. */
export const moneyOr = (c: number | null | undefined, missing: string, currency?: string) => (c == null ? missing : formatMoney(c, currency));
/** A rate, or "no rate yet" when it isn't added yet. */
export const pctOr = (r: number | null | undefined) => (r == null ? "no rate yet" : formatPct(r));

/** Cents → "12.34" for a prefilled money input. */
export const dollars = (c: number | null | undefined) => (c == null ? undefined : (c / 100).toFixed(2));
/** A rate stored as 0.2499 → "24.99" for a prefilled percent input. */
export const pctVal = (r: number | null | undefined) => (r == null ? undefined : String(Math.round(r * 10000) / 100));

export function accountOptions(o: Overview, types?: string[]) {
  return [["", "—"] as const, ...o.accounts.filter((a) => !types || types.includes(a.type)).map((a) => [String(a.id), a.name] as const)];
}

/**
 * What a bill can be paid with: checking, savings or a credit card. A bill already set to something else
 * (`current`) keeps that choice in the list, so editing it never loses it.
 */
export function billPayOptions(o: Pick<Overview, "accounts">, current?: number | null) {
  const options = o.accounts
    .filter((a) => ["checking", "savings", "hysa", "credit_card"].includes(a.type) || a.id === current)
    .map((a) => [String(a.id), a.name] as const);
  const closed = current != null && !options.some(([id]) => id === String(current)) ? [[String(current), "An account you closed"] as const] : [];
  return [["", "—"] as const, ...options, ...closed];
}

/** Accounts a paycheck can be deposited into, and whether each is savings (for the paycheck split). */
export function depositAccounts(o: Overview) {
  return o.accounts.filter((a) => ["checking", "savings", "hysa"].includes(a.type)).map((a) => ({ id: a.id, name: a.name, savings: a.type !== "checking" }));
}

export function stepHref(step: string, edit?: string | number) {
  return `/setup?step=${step}${edit != null ? `&edit=${edit}` : ""}`;
}

/** The anchor id of an item (its row, or its edit form when open). */
export const anchorId = (key: string | number) => `item-${key}`;

export function DeleteButton({ kind, id, label }: { kind: string; id: number; label: string }) {
  return (
    <DeleteForm
      action={deleteRecordAction}
      fields={{ kind, id, label }}
      title="You can undo this"
      confirm={`Delete ${label}?${kind === "account" ? " Its balance history and anything attached to it go too." : ""}\n\nYou can undo it right after, or later from the sidebar.`}
    >
      Delete
    </DeleteForm>
  );
}

/** Opens an item's edit form in place (`?edit=<id>`). */
export function EditLink({ step, editKey, name }: { step: string; editKey: string | number; name: string }) {
  return (
    <ButtonLink variant="secondary" size="sm" href={`${stepHref(step, editKey)}#${anchorId(editKey)}`} aria-label={`Edit ${name}`}>
      Edit
    </ButtonLink>
  );
}

export interface ListItem {
  key: string | number;
  main: ReactNode;
  sub?: ReactNode;
  /** Edit and Delete buttons. */
  actions?: ReactNode;
  /** Under the summary: what's still to add for it (RecordChips). */
  chips?: ReactNode;
  /** When set, shown in place of the row: this item's edit form. */
  editing?: ReactNode;
}

export function List({ items, empty }: { items: ListItem[]; empty: ReactNode }) {
  if (items.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="divide-y divide-slate-200 dark:divide-slate-800">
      {items.map((i) => (
        <li key={i.key} id={anchorId(i.key)} className="scroll-mt-4 py-3">
          {i.editing ? (
            <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-4 dark:border-blue-900 dark:bg-blue-950/30">{i.editing}</div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-48">
                <p className="font-medium">{i.main}</p>
                {i.sub && <p className="text-sm text-slate-600 dark:text-slate-400">{i.sub}</p>}
                {i.chips}
              </div>
              {i.actions && <div className="flex shrink-0 items-center gap-1">{i.actions}</div>}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Submit buttons under a form: "Add X" for a new item, "Save changes" + Cancel when editing. */
export function FormActions({ editing, addLabel, step, variant = "primary" }: { editing: boolean; addLabel: string; step: string; variant?: "primary" | "secondary" }) {
  if (!editing) {
    return (
      <div>
        <Button variant={variant}>{addLabel}</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button>Save changes</Button>
      <ButtonLink variant="ghost" href={stepHref(step)}>
        Cancel
      </ButtonLink>
    </div>
  );
}

/** Heading for an edit form shown in place of a list row. */
export function EditingTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-3 text-base font-semibold text-slate-900 dark:text-slate-100">Editing {children}</h3>;
}

export const hint = "text-sm text-slate-600 dark:text-slate-400";

/** `?edit=12` → 12; anything else → null. */
export const numId = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : null);

/**
 * A record's fields still to add (amber, each opening its field) and skipped ones (grey), from setup
 * progress. Shows the first few; Review lists them all.
 */
export function RecordChips({ progress, kind, id }: { progress?: SetupProgress; kind: FieldKind; id: number }) {
  if (!progress) return null;
  const later = progress.stillToAdd.filter((f) => f.kind === kind && f.id === id);
  const skipped = progress.skippedFields.filter((f) => f.kind === kind && f.id === id);
  if (later.length === 0 && skipped.length === 0) return null;
  const shown = later.slice(0, 3);
  const chip = "inline-flex items-center rounded-full border px-2 py-0.5 text-xs pointer-coarse:min-h-11 pointer-coarse:px-3";
  return (
    <ul className="mt-1.5 flex flex-wrap items-center gap-1.5" aria-label="Still to add">
      {shown.map((f) => (
        <li key={f.field}>
          <Link
            href={f.href}
            className={`${chip} border-amber-400 text-amber-900 underline-offset-2 hover:underline dark:border-amber-600 dark:text-amber-200`}
          >
            <span aria-hidden>+&nbsp;</span>
            {f.label}
          </Link>
        </li>
      ))}
      {later.length > shown.length && (
        <li>
          <Link href="/setup?step=review" className="text-xs text-amber-900 underline underline-offset-2 dark:text-amber-200">
            {later.length - shown.length} more
          </Link>
        </li>
      )}
      {skipped.map((f) => (
        <li key={`s-${f.field}`} className={`${chip} border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-400`}>
          {f.label}: skipped
        </li>
      ))}
    </ul>
  );
}
