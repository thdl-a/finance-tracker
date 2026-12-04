import type { DB } from "@/db/client";
import { buildDebts } from "./debt";
import { loadOverview } from "./overview";

export async function loadDebts(db: DB) {
  const o = await loadOverview(db);
  return buildDebts(o, new Date().toISOString().slice(0, 10));
}
