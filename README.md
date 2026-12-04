# Finance Tracker

A local-first personal finance app: credit cards and their rewards and promotions, loans, card debt payoff, 401k and Roth IRA, savings goals, subscriptions, spending, and a USD/CAD/GBP/EUR converter.

> Work in progress. Screenshots, an architecture diagram and decision records come in the showcase phase.

## Principles
- **Local first.** Your data lives in a SQLite file on your machine. Nothing leaves the machine unless you opt in, and even then only the card-offer lookup and exchange rates.
- **No sensitive card data.** The app stores only the issuer, product, network and last 4 digits.
- **History over overwrites.** Balance updates append dated snapshots. Net worth, payoff dates and projections are recalculated from them.
- **Integer cents.** Money is never stored as a float.
- **Pure, tested engine.** All finance math lives in `src/core` with no I/O.

## Quick start (macOS or Windows)
```bash
npm install
cp .env.example .env.local   # Windows: copy .env.example .env.local
npm run db:migrate
npm run dev                  # http://127.0.0.1:3000
```

## Scripts
| Script | What it does |
| --- | --- |
| `npm run dev` | Start the app on localhost only |
| `npm test` | Run the engine unit tests (Vitest) |
| `npm run typecheck` / `npm run lint` | Run the static checks |
| `npm run db:generate` | Create a migration after a schema change |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` |

## Project layout
```
src/core      pure calculation engine (amortization, payoff, retirement, rewards, alerts, fx)
src/db        Drizzle schema, client, migrations, seeds
src/app       Next.js UI
drizzle/      SQL migrations
```
