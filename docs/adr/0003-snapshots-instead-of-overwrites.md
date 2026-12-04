# 0003. Balance snapshots instead of overwrites

Status: accepted

## Context
Users update balances periodically (weekly or monthly). If an account row held a single mutable `balance`, history (net-worth over time, loan paydown, investment growth) would be lost and mistakes could not be traced.

## Decision
Accounts have no balance column. Every update appends a dated row to `balance_snapshots`. The current balance is the latest snapshot on or before a date; ties on the same date are broken by id. Net worth, utilization, payoff schedules and projections are derived from snapshots in the pure engine (`src/core/networth.ts`) rather than stored.

## Consequences
- Net worth at any past date can be computed, and a bad entry can be corrected by appending or undoing.
- Reads load all snapshots and compute in memory, which is fine at personal-finance scale (a few thousand rows).
- Liabilities (cards, loans) store positive balances with `is_liability`, so the sign convention lives in one place.
- Imported transactions are separate from balances; they do not rewrite snapshots.
