/**
 * Production smoke test of the sign-in gate (run after `npm run build`):  npx tsx scripts/smoke-production.ts
 * Starts `next start` against a throwaway DATA_DIR with a passcode set, then checks what a phone, an
 * attacker's page and the server scripts would see. Used in CI on Ubuntu and Windows.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { authFilePath, createAuthFile, issueToken, SESSION_COOKIE, writeAuthFile } from "@/auth/core";

const PORT = 3311;
const BASE = `http://127.0.0.1:${PORT}`;

async function main() {
  const dataDir = mkdtempSync(path.join(tmpdir(), "finance-smoke-"));
  const auth = createAuthFile("smoke test passcode", null);
  writeAuthFile(authFilePath(dataDir), auth);
  const cookie = `${SESSION_COOKIE}=${issueToken(auth, 600)}`;

  const next = path.join("node_modules", "next", "dist", "bin", "next");
  const server = spawn(process.execPath, [next, "start", "--hostname", "127.0.0.1", "--port", String(PORT)], {
    env: { ...process.env, DATA_DIR: dataDir, NODE_ENV: "production", ALLOWED_HOSTS: `127.0.0.1:${PORT}`, APP_RELEASE: "smoke" },
    stdio: ["ignore", "inherit", "inherit"],
  });

  const failures: string[] = [];
  const check = (name: string, ok: boolean, detail = "") => {
    console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : `  ${detail}`}`);
    if (!ok) failures.push(name);
  };

  try {
    let health: Response | null = null;
    for (let i = 0; i < 60 && !health; i++) {
      try {
        health = await fetch(`${BASE}/api/health`);
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (!health) throw new Error("The server didn't start within 60 seconds.");
    const body = await health.json();
    check("health check answers without signing in", health.status === 200 && body.ok === true && body.release === "smoke", JSON.stringify(body));

    const home = await fetch(`${BASE}/bills?tab=paused`, { redirect: "manual" });
    const homeHtml = await home.text();
    check("pages show sign-in instead", home.status === 200 && homeHtml.includes("Passcode") && homeHtml.includes("/bills?tab=paused"), String(home.status));

    // Tailscale Serve answers over https and passes requests on with this header.
    const viaServe = await fetch(`${BASE}/bills?tab=paused`, { headers: { "x-forwarded-proto": "https" }, redirect: "manual" });
    const viaServeHtml = await viaServe.text();
    check("pages show sign-in behind an https proxy", viaServe.status === 200 && viaServeHtml.includes("Passcode") && viaServeHtml.includes("/bills?tab=paused"), String(viaServe.status));

    const signIn = await fetch(`${BASE}/sign-in`);
    const html = await signIn.text();
    check("sign-in page loads", signIn.status === 200 && html.includes("Passcode"), String(signIn.status));

    // fetch() can't change the Host header, so use node:http for this one.
    const rebind = await new Promise<number>((resolve, reject) => {
      http.get({ host: "127.0.0.1", port: PORT, path: "/sign-in", headers: { host: "evil.example" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }).on("error", reject);
    });
    check("other host names are refused (DNS rebinding)", rebind === 421, String(rebind));

    const post = (passcode: string) =>
      fetch(`${BASE}/api/sign-in`, {
        method: "POST",
        body: new URLSearchParams({ passcode, remember: "on", next: "/bills" }),
        redirect: "manual",
      });
    const wrong = await post("not the passcode");
    check("a wrong passcode goes back to sign-in", wrong.status === 303 && wrong.headers.get("location") === "/sign-in?error=wrong&next=%2Fbills", `${wrong.status} ${wrong.headers.get("location")}`);
    const right = await post("smoke test passcode");
    const setCookie = right.headers.get("set-cookie") ?? "";
    check(
      "the right passcode signs in and returns to the page",
      right.status === 303 && right.headers.get("location") === "/bills" && setCookie.includes(`${SESSION_COOKIE}=`) && /httponly/i.test(setCookie),
      `${right.status} ${right.headers.get("location")} ${setCookie.slice(0, 60)}`,
    );

    const action = await fetch(`${BASE}/profiles`, { method: "POST", headers: { "next-action": "0123456789abcdef", "content-type": "text/plain" }, body: "[]", redirect: "manual" });
    check("server actions without a session get 401", action.status === 401, String(action.status));

    const forged = await fetch(`${BASE}/profiles`, { headers: { cookie: `${SESSION_COOKIE}=v1.1.9999999999.forged` }, redirect: "manual" });
    const forgedHtml = await forged.text();
    check("a forged session is refused", forgedHtml.includes("Passcode") && !forgedHtml.includes("New profile"), String(forged.status));

    const signedIn = await fetch(`${BASE}/profiles`, { headers: { cookie }, redirect: "manual" });
    const signedInHtml = await signedIn.text();
    check("a signed-in request gets the page", signedIn.status === 200 && signedInHtml.includes("New profile"), String(signedIn.status));
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 1000));
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed.`);
    process.exit(1);
  }
  console.log("\nAll production checks passed.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
