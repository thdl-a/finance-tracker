# 0006. FX provider chain with cached fallback

Status: accepted

## Context
The currency converter and foreign-currency subscriptions need USD/CAD/GBP/EUR rates. Free providers change, rate-limit or go down, and the app must keep working offline.

## Decision
Rates sit behind a small `RateProvider` interface. `providersFromEnv` builds an ordered chain: a keyed provider (Open Exchange Rates, selected with `FX_PROVIDER` and `FX_API_KEY`) first if configured, and Frankfurter (ECB reference rates, no key) always last as the fallback. `createFxService` tries providers in order, saves the first success to a file cache (`<DATA_DIR>/fx-cache.json`, shared by all profiles because rates are not personal data), and treats the cache as fresh for an hour. If every provider fails it returns the last cached quote flagged `stale` with the error, and only throws if there is no cache. Conversion uses cross rates computed from the USD base quote. Concurrent refreshes share one in-flight request.

## Consequences
- Works with zero configuration; a key improves freshness but is never required.
- The UI can show "stale" honestly instead of failing.
- Adding a provider means implementing one interface; the service is tested with fake providers and an injected `fetch`, so tests never hit the network.
- Rates are daily reference rates, not tradable quotes.
