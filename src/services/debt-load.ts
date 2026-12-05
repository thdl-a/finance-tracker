import type { DB } from "@/db/client";
import { today } from "@/core/dates";
import { buildDebts } from "./debt";
import { loadOverview } from "./overview";

export async function loadDebts(db: DB) {
  const o = await loadOverview(db);
  return buildDebts(o, today());
}
