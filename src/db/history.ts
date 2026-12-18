/**
 * Change history with undo.
 *
 * Every user-facing write goes through `recordChanges(db, label, rec => ...)`. Inside, `rec.insert`,
 * `rec.update` and `rec.delete` write the row AND log its before/after image in `change_log`, in one
 * transaction, grouped under one `change_batches` row ("Updated balances", "Deleted card ••1234").
 *
 * `revertBatch` applies the inverse of a batch as a NEW batch, so an undo can itself be undone (redo).
 * If a row changed after the batch, the revert reports a conflict instead of silently clobbering it.
 *
 * Deletes follow foreign keys automatically (read from the Drizzle schema): ON DELETE CASCADE children
 * are deleted through the recorder first and nullable references are set to NULL, so reverting a delete
 * brings back the dependent rows too.
 */
import { desc, eq, inArray, sql } from "drizzle-orm";
import { getTableConfig, type SQLiteColumn, type SQLiteTable } from "drizzle-orm/sqlite-core";
import type { DB } from "./client";
import * as schema from "./schema";
import { changeBatches, changeLog } from "./schema";

type Row = Record<string, unknown>;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Exec = DB | Tx;

/**
 * Tables that are not user data and are never recorded. The bank-sync ledgers are here so undoing a
 * sync can't erase the record of what was already brought in (which would bring it all back).
 */
const UNTRACKED = new Set(["change_batches", "change_log", "fx_rates", "sync_seen", "sync_runs"]);

interface TableInfo {
  name: string;
  table: SQLiteTable;
  pk: SQLiteColumn;
  pkKey: string; // JS property name of the primary key
  columnKeys: Map<string, string>; // db column name → JS property name
}

interface Reference {
  child: TableInfo;
  childKey: string; // JS property on the child row
  childColumn: SQLiteColumn;
  onDelete: "cascade" | "set null" | "restrict";
}

// ---------------------------------------------------------------- schema introspection (once)

const tables = new Map<string, TableInfo>();
const referencesTo = new Map<string, Reference[]>(); // parent table name → references

for (const value of Object.values(schema)) {
  if (!value || typeof value !== "object" || !(Symbol.for("drizzle:IsDrizzleTable") in value)) continue;
  const table = value as SQLiteTable;
  const cfg = getTableConfig(table);
  if (UNTRACKED.has(cfg.name)) continue;
  const columnKeys = new Map<string, string>();
  for (const [key, col] of Object.entries(table as unknown as Record<string, SQLiteColumn>)) {
    if (col && typeof col === "object" && "name" in col && cfg.columns.includes(col)) columnKeys.set(col.name, key);
  }
  const pk = cfg.columns.find((c) => c.primary);
  if (!pk) continue;
  tables.set(cfg.name, { name: cfg.name, table, pk, pkKey: columnKeys.get(pk.name)!, columnKeys });
}

for (const info of tables.values()) {
  for (const fk of getTableConfig(info.table).foreignKeys) {
    const ref = fk.reference();
    const parent = getTableConfig(ref.foreignTable).name;
    const childColumn = ref.columns[0] as SQLiteColumn;
    const onDelete = fk.onDelete === "cascade" ? "cascade" : fk.onDelete === "set null" || !childColumn.notNull ? "set null" : "restrict";
    const list = referencesTo.get(parent) ?? [];
    list.push({ child: info, childKey: info.columnKeys.get(childColumn.name)!, childColumn, onDelete });
    referencesTo.set(parent, list);
  }
}

export type TrackedTable = keyof typeof schema;

function info(tableName: string): TableInfo {
  const t = tables.get(tableName);
  if (!t) throw new Error(`Table "${tableName}" is not tracked by change history.`);
  return t;
}

function nameOf(table: SQLiteTable): string {
  return getTableConfig(table).name;
}

const pkString = (v: unknown) => String(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function selectRow(tx: Exec, t: TableInfo, pk: unknown): Promise<Row | undefined> {
  const rows = (await tx.select().from(t.table).where(eq(t.pk, pk)).limit(1)) as Row[];
  return rows[0];
}

// ---------------------------------------------------------------- recorder

export class Recorder {
  constructor(
    /** The open transaction, for reads that must see the same state as the writes. */
    readonly tx: Tx,
    readonly batchId: number,
  ) {}

  private async log(t: TableInfo, pk: unknown, action: "insert" | "update" | "delete", before: Row | null, after: Row | null) {
    await this.tx.insert(changeLog).values({ batchId: this.batchId, tableName: t.name, rowPk: pkString(pk), action, before, after });
  }

  async insert<T extends SQLiteTable>(table: T, values: T["$inferInsert"]): Promise<T["$inferSelect"]> {
    const t = info(nameOf(table));
    const [row] = (await this.tx.insert(t.table).values(values as Row).returning()) as Row[];
    await this.log(t, row[t.pkKey], "insert", null, row);
    return row as T["$inferSelect"];
  }

  /** Update one row by primary key. No-op changes are not logged. Returns the updated row. */
  async update<T extends SQLiteTable>(table: T, pk: unknown, patch: Partial<T["$inferInsert"]>): Promise<T["$inferSelect"]> {
    const t = info(nameOf(table));
    const before = await selectRow(this.tx, t, pk);
    if (!before) throw new Error(`${t.name} #${pk} not found`);
    const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => k !== t.pkKey && !same(before[k], v)));
    if (Object.keys(changed).length === 0) return before as T["$inferSelect"];
    const [after] = (await this.tx.update(t.table).set(changed).where(eq(t.pk, pk)).returning()) as Row[];
    await this.log(t, pk, "update", before, after);
    return after as T["$inferSelect"];
  }

  /** Delete one row by primary key, handling dependent rows first (see file header). */
  async delete(table: SQLiteTable | string, pk: unknown): Promise<void> {
    const t = info(typeof table === "string" ? table : nameOf(table));
    const before = await selectRow(this.tx, t, pk);
    if (!before) return;
    for (const ref of referencesTo.get(t.name) ?? []) {
      const children = (await this.tx.select().from(ref.child.table).where(eq(ref.childColumn, pk))) as Row[];
      for (const child of children) {
        const childPk = child[ref.child.pkKey];
        if (ref.onDelete === "cascade") await this.delete(ref.child.name, childPk);
        else if (ref.onDelete === "set null") await this.update(ref.child.table, childPk, { [ref.childKey]: null });
        else throw new Error(`Cannot delete ${t.name} #${pk}: ${ref.child.name} #${childPk} depends on it.`);
      }
    }
    await this.tx.delete(t.table).where(eq(t.pk, pk));
    await this.log(t, pk, "delete", before, null);
  }

  /** Raw access for reads inside the same transaction. */
  get db(): Tx {
    return this.tx;
  }
}

/** Run `fn` in a transaction, recording every change under one labeled batch. */
export async function recordChanges<T>(
  db: DB,
  label: string,
  fn: (rec: Recorder) => Promise<T>,
  opts: { revertOfBatchId?: number; origin?: "user" | "sync" } = {},
): Promise<{ result: T; batchId: number }> {
  return db.transaction(async (tx) => {
    const [batch] = await tx
      .insert(changeBatches)
      .values({ label, revertOfBatchId: opts.revertOfBatchId ?? null, origin: opts.origin ?? "user" })
      .returning({ id: changeBatches.id });
    const rec = new Recorder(tx, batch.id);
    const result = await fn(rec);
    // Drop empty batches (e.g. a save with no actual changes).
    const [{ n }] = await tx.select({ n: sql<number>`count(*)` }).from(changeLog).where(eq(changeLog.batchId, batch.id));
    if (Number(n) === 0) await tx.delete(changeBatches).where(eq(changeBatches.id, batch.id));
    return { result, batchId: Number(n) === 0 ? 0 : batch.id };
  });
}

// ---------------------------------------------------------------- revert

export interface RevertConflict {
  table: string;
  rowPk: string;
  action: "insert" | "update" | "delete";
  reason: string;
}

export type RevertResult =
  | { ok: true; revertBatchId: number }
  | { ok: false; conflicts: RevertConflict[]; alreadyReverted?: boolean };

export async function revertBatch(db: DB, batchId: number, opts: { force?: boolean } = {}): Promise<RevertResult> {
  const [batch] = await db.select().from(changeBatches).where(eq(changeBatches.id, batchId));
  if (!batch) throw new Error(`Change #${batchId} not found`);
  if (batch.revertedByBatchId) return { ok: false, conflicts: [], alreadyReverted: true };

  const entries = await db.select().from(changeLog).where(eq(changeLog.batchId, batchId)).orderBy(desc(changeLog.id));
  // Reverting an undo is a redo; reverting that redo is an undo again.
  const label = batch.revertOfBatchId && batch.label.startsWith("Undo: ") ? `Redo: ${stripPrefix(batch.label)}` : `Undo: ${batch.revertOfBatchId ? stripPrefix(batch.label) : batch.label}`;

  class ConflictAbort extends Error {
    constructor(readonly conflicts: RevertConflict[]) {
      super("conflicts");
    }
  }

  try {
    const { batchId: revertBatchId } = await recordChanges(
      db,
      label,
      async (rec) => {
        const conflicts: RevertConflict[] = [];
        for (const e of entries) {
          const t = info(e.tableName);
          const pk = t.pk.columnType.includes("Integer") ? Number(e.rowPk) : e.rowPk;
          const current = await selectRow(rec.db, t, pk);
          const conflict = (reason: string) => conflicts.push({ table: e.tableName, rowPk: e.rowPk, action: e.action, reason });

          if (e.action === "insert") {
            if (!current) continue; // already gone
            if (!same(current, e.after)) conflict("was edited after this change");
            const dependents = await countDependents(rec.db, t, pk);
            if (dependents > 0) conflict(`has ${dependents} newer dependent record(s)`);
            if (conflicts.length && !opts.force) continue;
            await rec.delete(t.table, pk);
          } else if (e.action === "update") {
            if (!current) {
              conflict("was deleted after this change");
              continue;
            }
            if (!same(current, e.after)) conflict("was edited again after this change");
            if (conflicts.length && !opts.force) continue;
            await rec.update(t.table, pk, e.before as Row);
          } else {
            if (current) {
              conflict("a record with the same id exists");
              continue;
            }
            await rec.insert(t.table, e.before as Row);
          }
        }
        if (conflicts.length && !opts.force) throw new ConflictAbort(conflicts);
      },
      { revertOfBatchId: batchId },
    );
    // Nothing left to change (e.g. the rows are already gone): still record the undo, so the
    // batch is marked reverted and the Undo button moves on instead of pointing at it forever.
    const markerId =
      revertBatchId ||
      (await db.insert(changeBatches).values({ label, revertOfBatchId: batchId }).returning({ id: changeBatches.id }))[0].id;
    await db.update(changeBatches).set({ revertedByBatchId: markerId }).where(eq(changeBatches.id, batchId));
    return { ok: true, revertBatchId: markerId };
  } catch (err) {
    if (err instanceof ConflictAbort) return { ok: false, conflicts: err.conflicts };
    throw err;
  }
}

async function countDependents(tx: Exec, t: TableInfo, pk: unknown): Promise<number> {
  let total = 0;
  for (const ref of referencesTo.get(t.name) ?? []) {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)` }).from(ref.child.table).where(eq(ref.childColumn, pk));
    total += Number(n);
  }
  return total;
}

const stripPrefix = (label: string) => label.replace(/^(Undo|Redo): /, "");

// ---------------------------------------------------------------- queries

export interface BatchSummary {
  id: number;
  label: string;
  createdAt: string;
  changeCount: number;
  tables: string[];
  revertedByBatchId: number | null;
  revertOfBatchId: number | null;
}

export async function listBatches(db: DB, { limit = 50, offset = 0 } = {}): Promise<BatchSummary[]> {
  const batches = await db.select().from(changeBatches).orderBy(desc(changeBatches.id)).limit(limit).offset(offset);
  if (batches.length === 0) return [];
  const counts = await db
    .select({ batchId: changeLog.batchId, tableName: changeLog.tableName, n: sql<number>`count(*)` })
    .from(changeLog)
    .where(inArray(changeLog.batchId, batches.map((b) => b.id)))
    .groupBy(changeLog.batchId, changeLog.tableName);
  return batches.map((b) => {
    const mine = counts.filter((c) => c.batchId === b.id);
    return {
      id: b.id,
      label: b.label,
      createdAt: b.createdAt,
      changeCount: mine.reduce((s, c) => s + Number(c.n), 0),
      tables: mine.map((c) => c.tableName),
      revertedByBatchId: b.revertedByBatchId,
      revertOfBatchId: b.revertOfBatchId,
    };
  });
}

export async function getBatchChanges(db: DB, batchId: number) {
  return db.select().from(changeLog).where(eq(changeLog.batchId, batchId)).orderBy(changeLog.id);
}

type BatchRow = typeof changeBatches.$inferSelect;

/**
 * What the global Undo and Redo buttons act on. Each user action starts a chain
 * (action ← undo ← redo ← undo …); its newest link (the tip) is the one to revert next.
 * An even-length chain back to the action means the action is in effect.
 * - undo: the most recently touched action still in effect → revert its tip (the action or its redo).
 * - redo: the most recently undone action → revert its undo; only while no new action came after it.
 */
export async function undoRedoTargets(
  db: DB,
): Promise<{ undo?: BatchRow & { title: string }; redo?: BatchRow & { title: string }; syncAfterUndo?: boolean }> {
  const all = await db.select().from(changeBatches).orderBy(desc(changeBatches.id));
  const byId = new Map(all.map((b) => [b.id, b]));
  const rootOf = (b: BatchRow) => {
    let depth = 0;
    let cur = b;
    while (cur.revertOfBatchId != null && byId.has(cur.revertOfBatchId) && depth < 10_000) {
      cur = byId.get(cur.revertOfBatchId)!;
      depth++;
    }
    return { root: cur, depth };
  };
  // Bank-sync batches arrive on their own (e.g. at 7:00): the buttons act on your own changes only.
  // A sync can still be undone from History.
  const newestAction = all.find((b) => b.revertOfBatchId == null && b.origin !== "sync")?.id ?? 0;
  let undo: (BatchRow & { title: string }) | undefined;
  let redo: (BatchRow & { title: string }) | undefined;
  for (const tip of all) {
    if (tip.revertedByBatchId != null) continue;
    const { root, depth } = rootOf(tip);
    if (root.origin === "sync") continue;
    if (depth % 2 === 0) undo ??= { ...tip, title: root.label };
    else if (tip.id > newestAction) redo ??= { ...tip, title: root.label };
    if (undo && redo) break;
  }
  // A bank sync still in effect after the change Undo would revert (e.g. linking accounts, then their
  // first sync): undoing it in one click could leave the synced rows behind, so the caller sends you to History.
  const syncAfterUndo = !!undo && all.some((b) => b.origin === "sync" && b.revertOfBatchId == null && b.revertedByBatchId == null && b.id > undo!.id);
  return { undo, redo, syncAfterUndo };
}

/** The batch the global "Undo" button reverts. */
export async function latestUndoable(db: DB) {
  return (await undoRedoTargets(db)).undo;
}
