/** Rows (newest first) split by day, with each day's total. */
export function groupByDay<T extends { date: string; amountUsdCents: number }>(rows: T[]): { date: string; totalCents: number; rows: T[] }[] {
  const days: { date: string; totalCents: number; rows: T[] }[] = [];
  for (const r of rows) {
    let day = days.at(-1);
    if (day?.date !== r.date) days.push((day = { date: r.date, totalCents: 0, rows: [] }));
    day!.rows.push(r);
    day!.totalCents += r.amountUsdCents;
  }
  return days;
}

/**
 * How many rows to show for a page of `size`: it runs on to the end of the day it stops in, so a day is
 * never cut in half (its total would look wrong), and doesn't leave just a few rows behind a button.
 */
export function pageEnd(rows: { date: string }[], size: number, slack = 5): number {
  if (rows.length <= size + slack) return rows.length;
  let end = size;
  while (end < rows.length && rows[end].date === rows[end - 1].date) end++;
  return rows.length - end <= slack ? rows.length : end;
}
