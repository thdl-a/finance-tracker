/**
 * Pinged by an open page while someone is using it (src/components/idle-lock.tsx): the request
 * itself is the point, since the proxy keeps the unlocked profile open for 5 more minutes.
 */
import { connection } from "next/server";

export async function GET() {
  await connection();
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
