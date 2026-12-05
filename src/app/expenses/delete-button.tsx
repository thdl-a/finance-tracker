import { deleteExpenseAction } from "@/app/actions/expenses";
import { DeleteForm } from "@/components/undo-toast";

export function DeleteExpenseButton({ id }: { id: number }) {
  return (
    <DeleteForm action={deleteExpenseAction} fields={{ id }} title="You can undo this">
      Delete
    </DeleteForm>
  );
}
