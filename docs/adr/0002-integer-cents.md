# 0002. Money as integer cents

Status: accepted

## Context
Floating-point arithmetic cannot represent most decimal amounts exactly, and errors accumulate across amortization schedules, payoff simulations and sums of transactions.

## Decision
Money is stored and computed as integers in the smallest unit (`*_cents` columns, `number` of cents in the engine). Rates (APR, reward rate, expected return) are stored as decimals (`0.2499`), since they are ratios, not money. Rounding happens at defined points, for example once per month's interest in amortization. Formatting to dollars happens only at the UI edge (`formatMoney`). Write services validate cents with `z.number().int()`.

## Consequences
- Sums are exact and tests can assert exact values.
- Every input form must convert dollars to cents, and every display must convert back; this is centralized in `src/core/money.ts`.
- Foreign-currency transactions keep both the original amount and `amount_usd_cents` plus the rate used, so history does not change when rates move.
- JavaScript numbers are safe up to about 9 quadrillion cents, far beyond personal finance.
