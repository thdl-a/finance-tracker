/**
 * Health check for the Windows server scripts: is the app up and can it read its data folder?
 * Public (the proxy skips it) and says nothing personal. Requesting it right after start also runs
 * instrumentation's register(), which in production waits for the first request.
 */
import { connection } from "next/server";
import { listProfiles } from "@/profiles";

export async function GET() {
  await connection();
  try {
    listProfiles();
    return Response.json({ ok: true, release: process.env.APP_RELEASE ?? null });
  } catch {
    return Response.json({ ok: false, release: process.env.APP_RELEASE ?? null }, { status: 503 });
  }
}
