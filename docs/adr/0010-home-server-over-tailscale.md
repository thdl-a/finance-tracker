# 0010. A home server over Tailscale, with a passcode, CI-gated deploys and bank sync

Status: accepted (partly supersedes [0001](0001-local-first-sqlite-per-profile.md))

## Context
The app ran only on the laptop where the data lived. That laptop isn't always on, and the owner wants to check the plan from an Android phone. Options considered:
- a synced folder shared between devices (SQLite can't safely have two writers, and a phone can't run the app)
- a rented server (puts the data in a provider's data centre, which needs database encryption first)
- a read-only snapshot for the phone
- an always-on PC at home

Only one person uses that PC.

## Decision
- **Where it runs:** the always-on Windows PC is the only place the live data lives. It runs `next start` bound to `127.0.0.1`. A scheduled task (S4U: no stored password, runs without anyone signed in) keeps it running and restarts it.
- **How devices reach it:** Tailscale Serve gives it a private HTTPS address that only the owner's devices can open. Funnel (public exposure) is never used.
- **Sign-in:** a passcode, stored as a scrypt hash, with HMAC-signed session cookies. The Next.js proxy is the first gate:
  - It refuses host names not in `ALLOWED_HOSTS` (DNS rebinding); loopback is always allowed.
  - It shows the sign-in page in place of any page without a session.
  - It answers server actions without a session with 401.
  - Every server action checks the session again itself, as the Next.js docs require. A test scans every `"use server"` file to enforce it.
- **Deploys** (laptop → PC): `npm run deploy` moves a `production` branch to a pushed, CI-green `main`. The PC polls that branch every 10 minutes and deploys only commits whose GitHub checks all passed. Each deploy:
  1. builds in its own release folder while the old one serves
  2. copies every database aside
  3. migrates (migrations are additive only)
  4. switches over and health-checks
  5. on failure, puts the databases back and restarts the previous release

  Nothing listens for incoming connections on the PC except Tailscale.
- **Bank sync:** SimpleFIN Bridge (read-only; about $15 a year) over Plaid, which needs a business relationship and has a 10-login limit on its free plan.
  - Its access key lives in a file next to the profile's database, never inside it. This keeps it out of undo history and backups.
  - Sync batches are marked `origin = "sync"`, so the global Undo button skips them.
  - Ids already brought in are kept outside history, so undoing a sync doesn't make the next one bring the data back.
- **Backups:** nightly, encrypted with a passphrase, written to a folder that Google Drive syncs, and verified by restoring each one right after writing it.
- **Public repo:** nothing identifying is committed. Machine names, paths and secrets live in a gitignored `.env.local`. A pre-push hook rejects any string from a gitignored list.

## Consequences
- The phone works anywhere, without the laptop. The data never sits on a third-party server; only SimpleFIN and MX see the bank data they fetch.
- The PC is now a single point of failure. Nightly verified backups and the deploy rollback cover the data, and the laptop can take over by restoring a backup.
- Machine names appear in public Certificate Transparency logs once Tailscale HTTPS is on, so the PC needs a generic name.
- The live databases are still unencrypted at rest; disk encryption on the PC covers that until the planned passphrase lock.
- Development stays on the laptop with fictional demo data; real data is never needed to build or test.
