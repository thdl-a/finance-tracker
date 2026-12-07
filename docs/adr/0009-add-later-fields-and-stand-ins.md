# 0009. Setup "Add later": nullable fields, conservative stand-ins and stored skips

Status: accepted

## Context
Setup asked for every value up front. Some are hard to find (a card's APR and limit, a loan's rate and monthly payment, a bill's exact amount, a goal's target), and these were `NOT NULL`, so a record couldn't be saved without them. The setup wizard asks the easy questions first and lets each field be added, skipped ("doesn't apply") or left for later.

## Decision
- The six columns are **nullable** (migration 0018): `credit_cards.apr`, `credit_cards.credit_limit_cents`, `loans.rate`, `loans.monthly_payment_cents`, `recurring_expenses.amount_cents`, `savings_goals.target_cents`. Null means "not added yet".
- **Add later is not stored.** A field in the setup-field registry that is empty and not skipped shows as "Still to add", so a wizard left halfway is remembered as well.
- **Skip is stored** in `skipped_fields` (kind, record id, field) and goes through the change log like every other write, so it can be undone.
- The core math stays numeric. Services swap in **stand-ins** at the boundary (`src/core/stand-ins.ts`), each on the safe side, and the plan always says what it estimated or left out:
  - card APR: 29.99%, so the card is paid first and its interest isn't underestimated;
  - card limit: unknown, so utilization leaves the card out rather than guessing;
  - loan rate: 0% and no extra money, because we can't tell whether paying it early pays off;
  - loan payment, bill amount: left out of what you must pay (never guessed), with a warning to add it;
  - goal target: no effect on the plan (goals are funded by their monthly amount), so it's only a reminder.
- Migrations run with foreign keys **off**. Table rebuilds run inside the migration transaction, where SQLite ignores `PRAGMA foreign_keys`, and with keys on, dropping `credit_cards` would cascade-delete its promotions. `PRAGMA foreign_key_check` runs afterwards.

## Consequences
- A record can be saved with only the easy fields, and the plan still builds.
- Every reader of these columns must handle null. The type checker enforces this, and the stand-in helpers keep the handling in one place.
- The plan can understate what must be paid while a loan payment or bill amount is missing. The notes are a warning, not just information, so this stays visible.
