import { deleteExpenseAction } from "@/app/actions/expenses";
import { DeleteForm } from "@/components/undo-toast";

export function DeleteExpenseButton({ id, name, className }: { id: number; name: string; className?: string }) {
  return (
    <DeleteForm action={deleteExpenseAction} fields={{ id }} title="You can undo this" aria-label={`Delete ${name}`} className={className}>
      Delete
    </DeleteForm>
  );
}
