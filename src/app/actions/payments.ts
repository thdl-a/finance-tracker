"use server";

import { revalidatePath } from "next/cache";
import { failure, FieldError, int, money, required, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { today } from "@/core/dates";
import { recordPayment } from "@/services/payments";
import { PAYMENT_KINDS } from "@/db/schema";

export type MarkPaidState = { error?: string; fields?: string[]; ok?: string; batchId?: number } | undefined;

/** "Mark paid". Fields: `ref` ("card:3", "loan:1", "bill:7"), `dueOn`, `amount`, `paidOn`, `fromAccountId` (blank = not from an account here). */
export async function markPaidAction(_: MarkPaidState, fd: FormData): Promise<MarkPaidState> {
  const { db } = await requireProfile();
  try {
    const [kind, id] = String(fd.get("ref") ?? "").split(":");
    const k = PAYMENT_KINDS.find((x) => x === kind);
    const dueOn = s(fd, "dueOn");
    if (!k || !Number.isInteger(Number(id)) || !dueOn) throw new Error("Something's off with this payment. Refresh the page and try again.");
    const amountCents = required(money(fd, "amount"), "amount");
    if (amountCents <= 0) throw new FieldError("Amount: enter more than $0.", "amount");
    const paidOn = s(fd, "paidOn");
    if (!paidOn) throw new FieldError("Date paid: pick the month, day and year.", "paidOn");
    if (paidOn > today()) throw new FieldError("Date paid can't be after today. Mark it paid once you've paid it.", "paidOn");
    const res = await recordPayment(db, { kind: k, id: Number(id), dueOn, paidOn, amountCents, fromAccountId: int(fd, "fromAccountId") });
    revalidatePath("/", "layout");
    return { ok: res.message, batchId: res.batchId };
  } catch (err) {
    return failure(err);
  }
}
