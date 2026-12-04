# Architecture

The app is a single Next.js process that talks to local files. Dependencies point downward: pages never touch the database directly, and the calculation engine knows nothing about I/O.

## Layers

```mermaid
flowchart TD
  UI["UI pages (src/app/**)<br/>server components + client forms"]
  ACT["Server actions (src/app/actions/*)<br/>validate, call a service, revalidate"]
  SVC["Services (src/services/*)<br/>setup, rewards, debt, retirement, dashboard, import"]
  CORE["Core engine (src/core/*)<br/>pure functions: amortization, payoff, rewards,<br/>retirement, networth, alerts, fx"]
  DB["DB + history (src/db/*)<br/>Drizzle schema, recordChanges, revertBatch"]
  PROF["Profiles (src/profiles/*)<br/>registry, restore points"]
  FX["FX (src/fx/*)<br/>providers, service, file cache"]
  IMP["Importers (src/importers/*)<br/>CSV presets, mapping, dedupe"]
  AI["AI lookup (src/ai/*)<br/>draft only, never saves"]
  CAT["Catalog (src/catalog/*, data/catalog)"]
  FILES[("DATA_DIR<br/>profiles.json, profiles/&lt;id&gt;/finance.db,<br/>restore-points/, trash/, fx-cache.json")]
  NET(("Network<br/>Frankfurter / OXR / Anthropic"))

  UI --> ACT
  UI -->|reads| SVC
  ACT --> SVC
  SVC --> CORE
  SVC --> DB
  SVC --> IMP
  ACT --> AI
  ACT --> PROF
  UI --> FX
  DB --> FILES
  PROF --> FILES
  PROF --> CAT
  FX --> FILES
  FX --> NET
  AI --> NET
```

- **UI pages** are async server components wrapped in `<Suspense>`. They call `requireProfile()`, which resolves the active profile from a cookie and opens that profile's database at request time.
- **Server actions** are thin: parse form data, call one service function, revalidate.
- **Services** load rows, hand plain data to the core engine, and shape the result for a page. Write services always go through `recordChanges`, so each user action is one undoable history entry.
- **Core engine** is pure TypeScript with no imports from the database, network or Next.js, which is why it is cheap to unit-test thoroughly.
- **Profiles** own the on-disk layout and lifecycle (create, rename, duplicate, trash, restore points) and apply migrations and reference data when a database is opened.

## Data flow: update a balance, dashboard recalculates

```mermaid
sequenceDiagram
  actor U as User
  participant P as Update balances page
  participant A as Server action
  participant S as setup.updateBalances
  participant H as recordChanges
  participant D as SQLite (profile db)
  participant Dash as Dashboard page
  participant E as Core engine

  U->>P: enter new balance, submit
  P->>A: form data
  A->>S: validated updates
  S->>H: label "Updated N balances"
  H->>D: BEGIN; insert change_batches
  H->>D: insert balance_snapshots row (append)
  H->>D: insert change_log row (after image)
  H->>D: COMMIT
  A-->>P: revalidate paths
  U->>Dash: open dashboard
  Dash->>D: load accounts + all snapshots (request time)
  Dash->>E: latestBalances, netWorth, utilization, alerts
  E-->>Dash: derived numbers
  Dash-->>U: net worth, debt, alerts recalculated
```

Nothing is stored as a "current balance" or "net worth": they are derived from snapshots every time.

## Data flow: undo

```mermaid
sequenceDiagram
  actor U as User
  participant A as Server action
  participant R as revertBatch
  participant D as SQLite
  participant H as recordChanges

  U->>A: click Undo on batch #42
  A->>R: revertBatch(42)
  R->>D: read change_log entries for #42 (newest first)
  loop each entry
    R->>D: read current row
    alt row differs from the logged "after" image
      R-->>A: conflict (edited later / has dependents)
    else matches
      R->>H: inverse op (delete / restore before image / re-insert)
    end
  end
  H->>D: new batch "Undo: ..." with revert_of = 42
  R->>D: mark #42 reverted_by = new batch
  A-->>U: done (Undo of the undo is Redo)
```

If any entry conflicts, the whole revert is rolled back and the conflicts are shown, unless the user forces it. Deletes cascade through the recorder, so undoing the delete of a card also restores its balance snapshots and promotions.

## Safety nets, from smallest to largest
1. **Undo** a single action (change log).
2. **Restore point**: whole-database copy, made manually, automatically before a schema migration, and before any restore.
3. **Trash**: deleting a profile moves its folder to `trash/` rather than deleting it.

## Further reading
Decisions and their trade-offs are recorded in [docs/adr](adr/).
