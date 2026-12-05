"use client";

/** Last-resort error screen (when even the app's frame fails to load). Renders its own page. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  console.error(error);
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0 }}>
        <div style={{ maxWidth: 480, textAlign: "center", padding: 32 }}>
          <title>Something went wrong</title>
          <h1 style={{ fontSize: 22 }}>Something went wrong</h1>
          <p style={{ color: "#475569" }}>Your data is safe — nothing was lost. Try again, or restart the app if it keeps happening.</p>
          <button onClick={() => retry()} style={{ marginTop: 16, padding: "8px 16px", borderRadius: 8, border: 0, background: "#2563eb", color: "white", fontSize: 14, cursor: "pointer" }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
