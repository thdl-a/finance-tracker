# 0001. Local-first, one SQLite file per profile

Status: accepted; partly superseded by [0010](0010-home-server-over-tailscale.md) (where it runs, and multi-machine use)

## Context
The app holds highly personal financial data and is used by one person (and possibly a partner or a what-if scenario) on one or two machines, on macOS and Windows. A hosted backend would add accounts, hosting cost and a privacy liability with no benefit for this use case.

## Decision
All data lives in SQLite files under a `DATA_DIR`. Each profile is its own database file (`profiles/<id>/finance.db`) with a small JSON registry (`profiles.json`) listing profiles. Access is through libSQL and Drizzle. Migrations are applied automatically when a profile is opened. The app binds to `127.0.0.1` only.

## Consequences
- Privacy by default; nothing leaves the machine except opt-in exchange-rate and card-lookup requests.
- Profiles are cheap to copy (what-if scenarios), back up (copy a file), delete (move to trash) and restore.
- Multi-machine use means pointing `DATA_DIR` at a synced folder and using one machine at a time; there is no merge or conflict resolution between concurrent writers.
- No built-in encryption yet; the libSQL client supports an encryption key, so a passphrase lock is possible later.
