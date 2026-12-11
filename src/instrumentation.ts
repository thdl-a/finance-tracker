/**
 * Runs once per server process. In production (`next start`) Next calls register() on the first
 * request, not at boot; the server scripts request /api/health right after starting, which triggers it.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const m = await import("./jobs/start");
      m.start();
    } catch (err) {
      // A problem with the daily jobs must never stop the app from serving.
      console.error("[jobs] Couldn't start the daily jobs:", err);
    }
  }
}
