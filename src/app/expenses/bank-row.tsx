import { setRowCategoryAction, setRowChoiceAction } from "@/app/actions/spending";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/field";
import { Button, Select } from "@/components/ui";
import { CATEGORIES } from "@/core/categories";

/** Change a bank row's category (once, or for the merchant), or leave it out of spending. */
export function BankRowControls({ id, category, merchant }: { id: number; category: string; merchant: string | null }) {
  return (
    <div className="grid gap-3">
      <ActionForm action={setRowCategoryAction} className="grid max-w-md grid-cols-1 gap-2 text-sm">
        <input type="hidden" name="id" value={id} />
        <Field label="Category">
          <Select name="category" defaultValue={category} className="min-w-0">
            {Object.entries(CATEGORIES).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        {merchant && (
          <label className="flex items-center gap-2 pointer-coarse:min-h-11">
            <input type="checkbox" name="always" className="size-4" />
            <span>Always use it for {merchant}</span>
          </label>
        )}
        <div>
          <Button variant="secondary" size="sm">
            Save category
          </Button>
        </div>
      </ActionForm>
      <NotSpendingButton id={id} />
    </div>
  );
}

function NotSpendingButton({ id }: { id: number }) {
  return (
    <form action={setRowChoiceAction} className="flex flex-wrap items-center gap-2 text-sm">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="choice" value="moved" />
      <Button variant="secondary" size="sm">
        Not spending
      </Button>
      <span className="text-sm text-slate-600 dark:text-slate-400">For money moved between your accounts, or paid toward a debt.</span>
    </form>
  );
}

/** Put a moved-money row back: your own mark is removed, an automatic one is overruled. */
export function CountAsSpendingButton({ id, marked, name }: { id: number; marked: boolean; name: string }) {
  return (
    <form action={setRowChoiceAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="choice" value={marked ? "" : "spending"} />
      <Button variant="ghost" size="sm" aria-label={`Count as spending: ${name}`}>
        Count as spending
      </Button>
    </form>
  );
}
