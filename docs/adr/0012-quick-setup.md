# 0012. Quick setup: only what the plan needs, then the plan

Status: accepted (builds on [0009](0009-add-later-fields-and-stand-ins.md))

## Context
Someone trying the app found setup too long: eight steps, and up to six screens per card, before the plan showed anything. Most of those questions refine the plan; they don't decide what to pay or when.

## Decision
- The welcome screen offers **Quick setup (about 10 minutes)** or **Full setup (about 30 minutes)**. The choice is kept in the profile's `setup.mode` setting. Profiles set up before the choice existed count as full.
- Quick setup goes through accounts, income, housing, cards, loans and bills (`QUICK_STEPS`). Each record gets only its first screens (`QUICK_SCREENS`), which hold every question with a high plan impact:
  - an account's balance
  - pay, how often and the next payday
  - rent or the mortgage payment
  - a card's balance, due day and APR
  - a loan's balance, payment and due day
- Bills are on one screen: the common ones with an amount box each, plus a few blank rows. One Save adds every row with an amount as one change (one Undo).
- After bills, setup goes straight to the Dashboard.
- Retirement and savings goals show under "Any time" in the step list and "For later" on Review. The 401(k) match is asked when a retirement account is added.
- Every detail past the first screens is still listed under Still to add (ADR 0009). The Dashboard's prompt counts these and the steps for later, and links to Review.
- Nothing was removed: full setup, every edit form and every field are unchanged.

## Consequences
- The plan shows after about 10 minutes, using the stand-ins from ADR 0009 for anything not given yet.
- The step count, "Continue" targets and Skip follow the chosen flow (`nextAfter`/`prevBefore` in `wizard/flow.ts`), so "Step 3 of 6" and the Dashboard's "Finish setup (5/6)" agree.
