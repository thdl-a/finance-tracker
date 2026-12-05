import { addExpenseAction, updateExpenseAction } from "@/app/actions/expenses";
import { ActionForm } from "@/components/action-form";
import { MoneyField, SelectField, TextField } from "@/components/field";
import { Button } from "@/components/ui";
import { CATEGORIES } from "@/core/categories";

export interface EditValues {
  id: number;
  date: string;
  amount: string;
  category: string;
  accountId: number;
  description: string;
  notes: string;
}

/** Add form (no `edit`) or inline edit form for a manual expense. */
export function ExpenseForm({ accounts, today, edit }: { accounts: { id: number; name: string }[]; today: string; edit?: EditValues }) {
  return (
    <ActionForm action={edit ? updateExpenseAction : addExpenseAction} resetOnSuccess={!edit} className="grid gap-3">
      {edit && <input type="hidden" name="id" value={edit.id} />}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <TextField label="Date" name="date" type="date" required defaultValue={edit?.date ?? today} />
        <MoneyField label="Amount" name="amount" required defaultValue={edit?.amount} hint="For a refund, put a minus sign, like -20.00" />
        <SelectField label="Category" name="category" defaultValue={edit?.category ?? "other"} options={Object.entries(CATEGORIES)} />
        <SelectField label="Card / account" name="accountId" defaultValue={edit ? String(edit.accountId) : undefined} options={accounts.map((a) => [String(a.id), a.name] as const)} />
        <TextField label="Description" name="description" placeholder="Merchant or what it was" defaultValue={edit?.description} />
        <TextField label="Note" name="notes" defaultValue={edit?.notes} />
      </div>
      <div>
        <Button>{edit ? "Save changes" : "Add expense"}</Button>
      </div>
    </ActionForm>
  );
}
