import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import type { statementPayment } from "@/core/statements";

/**
 * "Pay $X by <date>" for cards paid in full; "Minimum $Y due by <date> · $X avoids interest" for minimum
 * payers. With a payment marked paid: "Paid ✓", or what's left.
 */
export function StatementDue({ p, autopay }: { p: NonNullable<ReturnType<typeof statementPayment>> & { paidCents?: number }; autopay?: boolean }) {
  const auto = autopay ? " (autopay on)" : "";
  const paid = p.paidCents ?? 0;
  if (paid > 0 && paid >= p.plannedCents) {
    return (
      <span className="text-green-800 dark:text-green-300">
        Paid ✓ <span className="tabular-nums">{formatMoney(paid)}</span> for {formatDate(p.dueDate)}
      </span>
    );
  }
  if (paid > 0) {
    return (
      <>
        <span className="font-medium tabular-nums">{formatMoney(p.plannedCents - paid)}</span> left to pay by {formatDate(p.dueDate)} (<span className="tabular-nums">{formatMoney(paid)}</span> paid){auto}
      </>
    );
  }
  if (p.payInFull || p.minimumCents >= p.amountCents) {
    return (
      <>
        Pay <span className="font-medium tabular-nums">{formatMoney(p.amountCents)}</span> by {formatDate(p.dueDate)} to avoid interest{auto}
      </>
    );
  }
  if (p.zeroUntil) {
    return (
      <>
        Minimum <span className="font-medium tabular-nums">{formatMoney(p.minimumCents)}</span> due {formatDate(p.dueDate)} · 0% until {formatDate(p.zeroUntil)}
        {auto}
      </>
    );
  }
  return (
    <>
      Minimum <span className="font-medium tabular-nums">{formatMoney(p.minimumCents)}</span> due by {formatDate(p.dueDate)} · pay{" "}
      <span className="font-medium tabular-nums">{formatMoney(p.amountCents)}</span> to avoid interest{auto}
    </>
  );
}
