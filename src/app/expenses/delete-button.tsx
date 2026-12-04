import { deleteExpenseAction } from "@/app/actions/expenses";
import { Button } from "@/components/ui";

export function DeleteExpenseButton({ id }: { id: number }) {
  return (
    <form action={deleteExpenseAction}>
      <input type="hidden" name="id" value={id} />
      <Button variant="ghost" className="text-xs text-rose-600" title="Undoable from the sidebar or History">
        Delete
      </Button>
    </form>
  );
}
