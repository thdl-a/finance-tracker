# 0005. Card catalog plus AI drafts that require approval

Status: accepted

## Context
The best-card advisor needs reward structures (rates, caps, rotating programs, intro offers). These change, and models can be confidently wrong. Wrong rewards data would quietly produce wrong advice.

## Decision
- A bundled, schema-validated catalog (`data/catalog/cards.json`) is copied into each profile's `card_products` and `reward_rules` on open. Sync only updates rows still owned by the catalog (`source = "catalog"`), so user edits and approved lookups are never overwritten. Rotating quarters are entered by the user each quarter and never touched by sync.
- For cards not in the catalog, an optional lookup asks Claude (with web search restricted to issuer domains where recognizable) for a draft in the catalog format. The lookup returns a draft only; nothing is saved until the user reviews and approves it.
- Trust rules are enforced in code, not only in the prompt: `verified` confidence is kept only if the cited URL was actually retrieved in that lookup and is on an issuer domain, `verifiedAt` is set by the app, and rotating-quarter categories are never part of a draft.
- Each product and rule records its `source` (catalog, ai, manual) and confidence, and the UI shows "terms likely/uncertain" badges.

## Consequences
- The app works fully offline and without an API key.
- A human stays in the loop for AI-originated data, at the cost of one extra click.
- The catalog needs periodic manual verification; `verifiedAt` and confidence make staleness visible.
