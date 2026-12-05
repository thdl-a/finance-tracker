import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import type { statementPayment } from "@/core/statements";

/** "Pay $X by <date>" for cards paid in full; "Minimum $Y due by <date> · $X avoids interest" for minimum payers. */
export function StatementDue({ p, autopay }: { p: NonNullable<ReturnType<typeof statementPayment>>; autopay?: boolean }) {
  const auto = autopay ? " (autopay on)" : "";
  if (p.payInFull || p.minimumCents >= p.amountCents) {
    return (
      <>
        Pay <span className="font-medium tabular-nums">{formatMoney(p.amountCents)}</span> by {formatDate(p.dueDate)} to avoid interest{auto}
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
