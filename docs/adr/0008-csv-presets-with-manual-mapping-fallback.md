# 0008. CSV import: presets, detection, and a manual mapping fallback

Status: accepted

## Context
Bank and card CSV exports differ in column names, date formats, sign conventions (debits positive or negative, or split into two columns) and how card payments appear. Plaid-style aggregation is not available for a local-first app yet, and a single hard-coded format would break on the first unfamiliar file.

## Decision
- A **mapping** is plain JSON describing how to read a CSV: which columns hold date, description, amount (or debit/credit), the date format, the sign strategy, and rules for transfers and card payments. Because it is data, it can be stored and replayed.
- **Presets** are built-in mappings for common issuers (Chase, TD, Ally, Amex, Capital One, Discover, Citi). The importer detects the best match from the header row.
- If nothing matches, a **manual mapping** UI builds the same mapping object, so there is one code path.
- **Dedupe** assigns each row a content-hash id from account, date, amount, normalized description and an occurrence index. Re-importing the same or an overlapping file reproduces the same ids (enforced by a unique index on source and external id), while genuinely identical same-day rows get distinct indexes.
- Transfers and card payments are kept for reconciliation but flagged and excluded from spending. The whole import is one history batch, so it can be undone.
- Importers implement a small `Importer` interface (`source` is `csv` or `plaid`) so a future Plaid importer fits the same pipeline.

## Consequences
- New banks usually need a preset (a few lines) rather than new code; unusual files still work through manual mapping.
- Dedupe is deterministic and needs no state beyond the transactions table, but editing a description the bank later changes will look like a new row.
- Preset accuracy depends on exports staying stable; fixtures and tests pin the current formats.
