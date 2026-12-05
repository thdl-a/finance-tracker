# UX plan: make the app easy for a non-technical user

Audit date: 2026-12-05 (read-only; four parallel reviews: copy, layout, onboarding, safety/accessibility). Line numbers refer to commit `4df42ef`.

## Executive summary: the three biggest changes

1. **Make it a guided flow that ends in a plan, not a dashboard.**
   - Today setup is 7 tabs you can click in any order, then a text link: "Done — go to dashboard" (`src/app/setup/page.tsx:54-87`).
   - The sidebar has 12 equal links with Setup 10th and no highlight for the page you're on (`src/components/sidebar.tsx:10-23, :68`).
   - Change: a step-by-step setup with Back / "Save & continue" buttons, a Review screen, then a **"Your plan"** home page with a checklist per paycheck. The sidebar drops to 4 main links.
2. **Let people edit what they entered, and stop forms erasing their typing.**
   - Only card payment settings can be edited. Income, loans, accounts, bills, goals and retirement accounts can only be deleted and re-added (`src/app/setup/steps.tsx:43-54`).
   - **Confirmed bug:** React clears the whole form on every submit, even when the save fails. A typo on the 15-field card form wipes all of it (`src/components/action-form.tsx:21`; checked in `react-dom` at line 9341).
3. **Speak plain English.**
   - Errors show code field names, e.g. "netPerPaycheckCents: Too small: expected number to be >=0" (`src/app/actions/setup.ts:35`).
   - Internal values show as text: "student", "HYSA", "intro apr", and database table names on History.
   - Jargon is unexplained: APR, MAGI, avalanche/snowball, utilization, deferred interest.

## Screen-by-screen plan

### All pages

| Where | Before | After |
|---|---|---|
| `sidebar.tsx:10-23` | 12 flat links | **Your plan · Update balances · Spending · Overview**, then a collapsed "Details" group (Cards, Debt, Retirement) and "Settings & tools" group (My info, Currency, History, Profiles) |
| `sidebar.tsx:68` | No marker for the current page | Highlight it (`aria-current` and a background) |
| `sidebar.tsx:31`, `layout.tsx:14` | Fixed sidebar leaves about 70px for content on a phone | Hide the sidebar on small screens behind a menu button; less padding |
| `ui.tsx:44-57` | Every button the same size; primary is dark grey like the text | Blue primary, an `lg` size for wizard buttons, and a red "danger" style. One primary action per page, placed in the page header |
| `ui.tsx:34`, everywhere | Small uppercase grey section titles; 123 uses of `text-xs` | Section titles `text-lg` in sentence case; labels and inputs `text-base`; `text-xs` only for timestamps |
| `ui.tsx:65` | Inputs remove the focus outline | A visible blue focus ring |
| `text-slate-400` (about 2.5:1 contrast) | Fails accessibility contrast | `text-slate-600` minimum; add `dark:` variants on hints (`field.tsx:9`, `date-field.tsx:77`) |
| `<details>` toggles, e.g. `steps.tsx:118, :253`, `cards/page.tsx:146`, `expenses/page.tsx:151` | Look like plain grey text | A shared "More options ▸" disclosure that looks clickable |
| All dates | "2026-12-05"; month titles "2026-12" (`expenses/page.tsx:105`) | "Dec 5, 2026"; "December 2026" |
| No `error.tsx` | Any thrown error shows Next's crash screen | Friendly error page: "Something went wrong. Your data is safe. Try again" |
| Charts (`net-worth-chart.tsx`, `trend-chart.tsx`, `projection-chart.tsx`) | No legend, no text alternative | Legend and an `aria-label` summary |

### Errors and forms (`action-form.tsx`, `actions/setup.ts:33-38`, `actions/expenses.ts:17`)

- **Before:** forms wipe on failure (confirmed). "Add" forms reuse the same success key, so they only reset after the first save. There's no "Saving…" text, and errors use code field names.
- **After:**
  - Submit by hand so a failed save keeps what was typed.
  - Add a `SubmitButton` that shows "Saving…" and blocks double-clicks.
  - Map field names to labels in messages, e.g. "Interest rate must be between 0 and 100%".
  - Outline the field with the problem in red and focus it.
- **Before:** `date-field.tsx:42` silently drops a date with only 1 or 2 of the 3 dropdowns picked.
- **After:** show "Pick the year too".
- **Before:** `steps.tsx:232` says the nickname is "required if not in the list", but the code doesn't require it.
- **After:** label it "Optional".

### Setup (`setup/page.tsx`, `steps.tsx`, `housing-step.tsx`)

| Where | Before | After |
|---|---|---|
| `page.tsx:54-87` | Pill tabs and text links | "Step 3 of 8" progress bar; Back / Save & continue / "Skip, doesn't apply" buttons; new Review step with Edit on every item; finishes with "See my plan →" |
| (new) | No list of what to have ready | Checklist first: pay stub, card statements, loan site, 401(k) site, list of bills |
| Step order | Income → Accounts → Housing → Cards… | Accounts → Income (with "deposited into") → Housing → Cards → Loans → Retirement → Bills, so dropdowns have something to choose from |
| `steps.tsx:230-276` card form | 12 fields, plus promo fields | 5 shown (card, last 4, balance, limit, interest rate). Payment details are under "More options". Special-rate question: "Is part of this balance on a 0% or special offer?" |
| `:305-342` loan form | Student-loan fields shown for car loans | Pick the loan type first, then show only fields that apply |
| `:375-408` retirement | Two 8-field forms side by side | "What kind of account?", then one short form |
| `:437` bills | Currency and Category always shown | Under "More options"; the bills checklist goes first |
| `housing-step.tsx:35-79` | Rent and Own forms both open | A Rent / Own choice that opens one form |
| `housing-step.tsx:61` | "edit it under Loans" (that editor doesn't exist) | A real Edit link |
| Copy | "Statement closes on day", "Purchase APR", "Net paycheck" | "Day your bill is created each month", "Interest rate (APR)", "Take-home pay per paycheck", each with a "where to find it" hint |
| Raw values | `l.loanType` (`:295`), `p.kind.replace` (`:219`), `r.kind` (`:423`), `a.type.toUpperCase()` (`:146`) | "Student loan", "0% on purchases", "Bill", "High-yield savings" |

### Dashboard (`src/app/page.tsx`): becomes Overview

- **Before:** 10 equal blocks, with payments due and alerts at the bottom below exchange rates (`:47-146`). Adding one item makes it show $0 tiles that look broken.
- **After:** a "Needs attention" block first (payments due plus alerts), then the stats, then the chart.
  - Exchange rates move to Currency.
  - The 5% bonus line moves to Cards.
  - Set-aside moves to the plan page.
  - A partly finished setup shows a "Finish setup (3/7)" banner.

### Debt (`debt/page.tsx`, `planner.tsx`, `extra.tsx`)

- **Before:** the subtitle leads with "Compare avalanche and snowball strategies", followed by 8 blocks, and the answer is spread across two cards.
- **After:** one answer card first: "Pay $X/month. Put the extra on **Card A**. Debt-free by June 2028."
  - The comparison, chart, what-if and pay-by-date sections go under "Compare options".
  - The strategy names become "Highest interest first (saves the most)" and "Smallest balance first (quick wins)".
  - The debts table moves to the top, with Edit links.
  - The empty state tells "debt-free" apart from "nothing entered yet".
  - "Monthly budget" becomes "How much you can pay toward debt each month", so it isn't confused with spending budgets.

### Cards (`cards/page.tsx`, `promotions.tsx`, `rotating-grid.tsx`, `cards/lookup/*`)

- **Before:**
  - The only edit is a tiny "Payment settings" toggle.
  - Add and Look up are links in the subtitle.
  - The promo form shows 3 groups of fields at once.
  - The lookup page talks about an API key and `.env.local`, and shows "Slug" and token counts (`lookup-client.tsx:105, :159, :412`).
- **After:**
  - An "Edit card" button opens the full card form.
  - Add card and Look up become header buttons.
  - Pick the promo type first, then show its fields.
  - The rotating grid shows only the current quarter by default.
  - Lookup copy: "Automatic lookup isn't set up. You can enter the rewards yourself."
  - After a lookup, show "Now add your own card →".

### Update balances (`balances/page.tsx`)

- **Before:** the second box is labelled only by its placeholder "statement" (`:57, :76`). Save is at the bottom of a long form, and fixed widths break on small screens.
- **After:** column headers "Balance today" and "Last bill (optional)", a Save button that stays at the bottom of the screen, and a layout that stacks on small screens.

### Spending (`expenses/*`)

- **Before:** Add, Budgets and the month list are stacked as equals. Edit is tiny grey text; "manual" and "imported" labels are shown.
- **After:** the month list is the main view, with an "Add expense" header button and Budgets as a tab. Edit and Delete are proper buttons. Labels read "added by you" and "from bank file".

### Retirement (`retirement/page.tsx`)

- **Before:** up to 3 banners come first, plus MAGI and "phase-out" wording. "Update the yearly limits table" is a dead end, since you can't reach that table (`:97`).
- **After:** one "Heads-up" list. "Estimated yearly income for taxes (MAGI)" with a hint. Plain eligibility sentences. Remove the dead-end instruction.

### History and profiles (safety)

- **Before:**
  - "Delete forever" erases a profile in one click (`profiles/page.tsx:125`).
  - Restore replaces all data in one click (`history/page.tsx:76`).
  - Deleting a restore point is one click (`:82`).
  - Undo conflicts show table names (`revert-button.tsx:24`).
  - Setup "Delete" removes an account and everything attached with one click (`steps.tsx:49`).
- **After:**
  - Delete forever needs you to type the name.
  - Restore asks for confirmation and says a copy is saved first.
  - Restore points get the plain name "saved copy".
  - Conflicts read like "You edited this card again later."
  - Delete confirms and shows "Deleted. [Undo]".
- **Profile creation** goes straight to setup, and the birth-year field explains why it's asked (`profiles/page.tsx:53`, `actions/profiles.ts:55`).

### Shared vocabulary

Use one term for each concept everywhere:

| Use | Instead of |
|---|---|
| take-home pay | net |
| pay before taxes | gross |
| last bill's balance | statement balance |
| special rate | promo / split balance / intro APR |
| Bills & subscriptions | recurring cost |
| Remove | delete / clear |
| saved copy | restore point / snapshot |
| turn on the bonus | activate |
| interest rate (APR), on first use per page | APR |
| Bank or company | institution / servicer / issuer |
| spending | transactions / expenses |

## Phased roadmap

### Phase 1: quick wins (copy and styling only, low risk)

- Plain-English labels, hints and alerts, plus the shared vocabulary.
- Friendly validation messages.
- Readable dates.
- Button styles and sizes, focus ring, contrast and text sizes.
- Current-page highlight in the sidebar; Next/Back as buttons.

### Phase 2: safety and states

- Fix the form wipe on error, add "Saving…" buttons and block double-submits.
- Error page.
- Confirmations for delete, restore and delete-forever, with an Undo link after deleting.
- Empty states that tell first-time visitors what to do next.
- Profile creation goes straight to setup.
- Loading placeholders and the partial-date warning.

### Phase 3: structural

- Edit for every record type.
- The guided setup: what-to-have-ready checklist, new order, progress bar, skip, Review screen.
- Short forms with "More options".
- New navigation with the dashboard renamed Overview.
- Debt page that leads with the answer.
- Phone-friendly layout.
- The **"Your plan"** page (`src/app/page.tsx`, engine `src/core/plan.ts`). Decisions (2026-12-05):
  - **View:** both, per paycheck (default) and per month, switchable.
  - **Order for spare money**, by interest rate against an expected investment return of 7.5% (a setting):
    1. Bills, everyday spending and minimums always come first; store financing is cleared before its deadline.
    2. A 0% or special rate ending soon whose normal rate is above 7.5%.
    3. The full 401(k) employer match.
    4. Checking cushion.
    5. Emergency fund (3 months of expenses, a setting), then the person's own savings goals.
    6. Debts above 7.5%, highest rate first.
    7. Roth IRA up to the limit.
    8. More 401(k).
    9. Debts at 7.5% or less.
    10. Extra savings.
  - **Spending money:** estimated from the last 3 full months of logged spending (bills left out). If there's no history, the total of spending limits is used. An own figure can be set.
  - **Checking cushion:** 1.5 months of expenses, or the bank's minimum balance to avoid fees if that's higher. That minimum is a new optional field on bank accounts, e.g. $250. Checking above the cushion moves to savings (HYSA).

**Effort and order:** Phases 1 and 2 are each about a session; Phase 3 is the large one. Start with Phase 2's form-wipe fix, since it's a real bug you'll hit with real data.
