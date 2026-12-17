import { setRowCategoryAction, setRowChoiceAction, updateRowsAction } from "@/app/actions/spending";
import { ActionForm } from "@/components/action-form";
import { buttonClass } from "@/components/button-styles";
import { Button, Select } from "@/components/ui";
import { CATEGORIES } from "@/core/categories";

/** Change a bank row's category (once, or for the merchant), or leave it out of spending. */
export function BankRowControls({ id, category, merchant }: { id: number; category: string; merchant: string | null }) {
  return (
    <details className="mt-2">
      <summary className={`${buttonClass("secondary", "sm")} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>Change</summary>
      <div className="mt-2 grid gap-3">
        <ActionForm action={setRowCategoryAction} className="grid max-w-md grid-cols-1 gap-2 text-sm">
          <input type="hidden" name="id" value={id} />
          <label className="grid grid-cols-1 gap-1">
            <span className="font-medium">Category</span>
            <Select name="category" defaultValue={category} className="min-w-0">
              {Object.entries(CATEGORIES).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </label>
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
    </details>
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
      <span className="text-xs text-slate-500 dark:text-slate-400">For money moved between your accounts, or paid toward a debt.</span>
    </form>
  );
}

/** Put a moved-money row back: your own mark is removed, an automatic one is overruled. */
export function CountAsSpendingButton({ id, marked }: { id: number; marked: boolean }) {
  return (
    <form action={setRowChoiceAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="choice" value={marked ? "" : "spending"} />
      <Button variant="ghost" size="sm">
        Count as spending
      </Button>
    </form>
  );
}

const BULK_FORM = "spending-selected";

/** A row's checkbox for the bar above the list. */
export function SelectRow({ id, name }: { id: number; name: string }) {
  return (
    <label className="-m-2 flex shrink-0 cursor-pointer items-center p-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center">
      <input type="checkbox" name="ids" value={id} form={BULK_FORM} aria-label={`Select ${name}`} className="size-4" />
    </label>
  );
}

/** Change every selected row at once: a category, or leave them out of spending. One change in History. */
export function BulkBar() {
  return (
    <ActionForm action={updateRowsAction} id={BULK_FORM} resetOnSuccess className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-2 text-sm dark:bg-slate-900">
      <span className="text-slate-600 dark:text-slate-300">Selected rows:</span>
      <Select name="category" defaultValue="" aria-label="New category for the selected rows" className="min-w-0">
        <option value="" disabled>
          Category…
        </option>
        {Object.entries(CATEGORIES).map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </Select>
      <Button variant="secondary" size="sm" name="op" value="category">
        Change category
      </Button>
      <Button variant="secondary" size="sm" name="op" value="moved">
        Not spending
      </Button>
    </ActionForm>
  );
}
