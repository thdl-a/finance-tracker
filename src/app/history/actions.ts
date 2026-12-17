"use server";

import { requireProfile } from "@/server/profile-context";
import { batchDetails } from "./details";

/** What a History entry changed. Loaded when it's opened: an import can hold thousands of rows. */
export async function batchDetailsAction(batchId: number) {
  const { db } = await requireProfile();
  if (!Number.isInteger(batchId)) return null;
  return batchDetails(db, batchId);
}
