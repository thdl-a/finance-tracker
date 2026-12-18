import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { buttonClass, FOCUS_RING, type ButtonSize, type ButtonVariant } from "./button-styles";

export { Button } from "./button";

export const PROFILE_COLOR_CLASS: Record<string, string> = {
  slate: "bg-gray-500",
  blue: "bg-sky-500",
  green: "bg-green-600",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  violet: "bg-violet-500",
  teal: "bg-teal-500",
};

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 max-w-3xl text-base text-slate-600 dark:text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, children, className, actions, id }: { title?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode; id?: string }) {
  return (
    // min-w-0: a wide child (a table that scrolls sideways, a long select) never stretches the card past the screen.
    <section id={id} className={cx("min-w-0 scroll-mt-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900", className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
          {title && <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** A link that looks like a button (for "Next step", "Start setup" and other navigation). */
export function ButtonLink({ variant = "primary", size = "md", className, ...props }: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <Link {...props} className={buttonClass(variant, size, className)} />;
}

/** Points right on something that opens; give it the class that turns it down while open. */
export function Chevron({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={cx("size-4 shrink-0 transition-transform", className)} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 3.5 4.5 4.5L6 12.5" />
    </svg>
  );
}

/** "More options ▸": a collapsible section whose toggle looks clickable. */
export function Disclosure({ summary, children, className, open }: { summary: ReactNode; children: ReactNode; className?: string; open?: boolean }) {
  return (
    <details className={cx("group", className)} open={open}>
      <summary
        className={cx(
          "inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 py-1 -ml-2 pointer-coarse:min-h-11 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 [&::-webkit-details-marker]:hidden",
          FOCUS_RING,
        )}
      >
        <Chevron className="[details[open]>summary>&]:rotate-90" />
        {summary}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

export function Input(props: ComponentProps<"input">) {
  return (
    <input
      {...props}
      className={cx(
        "rounded-lg border border-slate-300 bg-white px-3 py-2 text-base outline-none pointer-coarse:min-h-11 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-600/40 aria-[invalid=true]:border-rose-500 dark:border-slate-600 dark:bg-slate-950",
        props.className,
      )}
    />
  );
}

export function Select(props: ComponentProps<"select">) {
  return (
    <select
      {...props}
      className={cx(
        "rounded-lg border border-slate-300 bg-white px-3 py-2 text-base outline-none pointer-coarse:min-h-11 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-600/40 aria-[invalid=true]:border-rose-500 dark:border-slate-600 dark:bg-slate-950",
        props.className,
      )}
    />
  );
}

export function Dot({ color }: { color: string }) {
  return <span className={cx("inline-block h-2.5 w-2.5 rounded-full", PROFILE_COLOR_CLASS[color] ?? "bg-slate-400")} />;
}

/** What a page shows before there's anything in it: a short explanation and, ideally, one next step. */
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-base text-slate-600 dark:border-slate-700 dark:text-slate-400">
      <div className="mx-auto max-w-xl">{children}</div>
      {action && <div className="mt-4 flex justify-center gap-2">{action}</div>}
    </div>
  );
}
