/** Button looks, shared by <Button> and links styled as buttons. */
export type ButtonVariant = "primary" | "secondary" | "danger" | "danger-ghost" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

const join = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";

export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", extra?: string) {
  return join(
    // Touch screens: every button is at least 44px tall, however small it looks with a mouse.
    "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11",
    FOCUS_RING,
    size === "sm" && "px-2.5 py-1 text-sm",
    size === "md" && "px-4 py-2 text-sm",
    size === "lg" && "px-5 py-2.5 text-base",
    variant === "primary" && "bg-blue-600 text-white shadow-sm hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600",
    variant === "secondary" &&
      "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800",
    variant === "danger" && "bg-rose-600 text-white hover:bg-rose-700",
    variant === "danger-ghost" && "text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950",
    // Quiet, but still clearly a button: a soft tint in the action colour instead of the normal button's outline.
    variant === "ghost" && "bg-blue-600/10 text-blue-800 hover:bg-blue-600/20 dark:bg-blue-400/15 dark:text-blue-200 dark:hover:bg-blue-400/25",
    extra,
  );
}
