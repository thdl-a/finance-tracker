# 0004. App-level change log for undo, not database triggers

Status: accepted

## Context
Users should be able to undo any save, including deletes that cascade to other rows (deleting a card removes its balance snapshots and promotions), and to redo an undo. Options were SQLite triggers writing to an audit table, or recording changes in application code.

## Decision
All user-facing writes go through `recordChanges(db, label, fn)`. Inside, a `Recorder` exposes `insert`, `update` and `delete` which perform the write and log the before/after row image in `change_log`, in one transaction, under one `change_batches` row (the label shown in History). `revertBatch` applies the inverse as a new batch linked by `revert_of_batch_id`, so redo is simply undoing the undo. Before reverting, it compares each current row with the logged image and reports a conflict instead of silently overwriting later edits. Deletes read foreign keys from the Drizzle schema to cascade or null dependents through the recorder, so they are logged and reversible too. `fx_rates` and the log tables are not tracked.

## Consequences
- A user action maps to exactly one batch with a human label, which triggers cannot know.
- Conflict detection and dependent handling are explicit and unit-tested.
- Writes that bypass `recordChanges` (raw SQL, scripts) are not undoable; the discipline is enforced by convention and by routing everything through services. Reference-data seeding is deliberately unrecorded.
- Each change stores full row images, trading disk space for simple, reliable reverts.
