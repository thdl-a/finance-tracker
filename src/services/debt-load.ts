import type { DB } from "@/db/client";
import { today } from "@/core/dates";
import { buildDebts } from "./debt";
import { loadOverview } from "./overview";

export async function loadDebts(db: DB) {
  const now = today();
  const o = await loadOverview(db, now);
  return buildDebts(o, now);
}
