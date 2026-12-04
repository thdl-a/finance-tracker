# 0007. Next.js Cache Components with request-time personal data

Status: accepted

## Context
The app uses Next.js 16 with `cacheComponents` enabled. Everything meaningful here is per-profile, mutable personal data (and "today" matters for alerts and promotions), so serving cached or prerendered output would show stale or wrong numbers, or someone else's profile's.

## Decision
Pages render a static shell and stream the data-dependent part inside `<Suspense>`. Data access goes through `requireProfile()`, which reads the profile cookie (a request-time API) and calls `io()` so the rest of the render is explicitly dynamic and never part of a prerendered or cached result. Pages that depend on the current time (currency, FX widget) do the same. We do not use `"use cache"` for anything that reads a profile database. Server actions mutate through services and revalidate the affected paths.

## Consequences
- No risk of cross-profile or stale personal data from framework caching.
- Fast first paint of the layout and navigation, with data streaming in.
- Every new data-backed page must follow the same Suspense plus `requireProfile()` pattern; the Playwright smoke test that visits every page catches missing boundaries.
- Opting into caching for public, non-personal data (for example the card catalog) remains possible later.
