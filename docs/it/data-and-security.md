# Data and security

## Where data lives
One folder (`DATA_DIR`, default `data/`) holds everything personal: the profile list, one SQLite database per profile, saved copies and deleted profiles. There is no cloud account and no cloud database.

The app runs one of two ways:
- **On your computer** (`npm run dev`): only that computer can open it.
- **As a home server** ([guide](home-server.md)): it runs on an always-on PC at home, and your own devices open it over Tailscale. The data stays on that PC.

## Controls

| Risk | Control |
| --- | --- |
| Card numbers leaking | Only the last 4 digits are stored. Full numbers and security codes are never asked for |
| Personal data committed to Git | `data/`, `*.db`, `.env*`, imports and backups are ignored by Git |
| Secrets committed to Git | A secrets scan (gitleaks) runs on pushes to `main` and on pull requests |
| Personal details in a public repo | A pre-push hook and `npm run deploy` refuse commits containing any string listed in the gitignored `.private-strings` file (real figures, names, machine names) |
| Other people on the network reaching the app | It listens on `127.0.0.1` only. As a home server, only Tailscale Serve forwards to it, and only devices on your tailnet can connect. Never use Tailscale Funnel for it |
| Someone with one of your devices | Home server: a passcode is required on every device. Sessions expire after 90 days ("remember this device") or 12 hours. Changing the passcode signs out every device. After 5 wrong tries, waits grow from 30 seconds to 15 minutes |
| Someone else who uses the app | Each profile has its own 4-digit PIN and locks after 5 minutes without use, on switching profiles, or on Lock. After 3 wrong PINs, waits grow from 30 seconds to an hour. A PIN keeps people out in the app; it doesn't encrypt the data folder |
| A web page attacking the app through your browser (DNS rebinding) | Requests are refused unless the address is one listed in `ALLOWED_HOSTS` (or the computer itself) |
| An action reached without signing in | The proxy refuses it, and every server action checks the session again itself. A test fails the build if any action doesn't |
| A bad change or update | Every save can be undone. A full copy is made automatically before a database update and before a restore (the newest 20 are kept). Home server deploys also copy every database aside first and roll back if the new version doesn't start |
| Accidental profile deletion | Deleted profiles go to a trash and can be restored, or erased for good |
| Uploaded bank files lingering | CSV files are read in memory and not saved; only the transactions are stored |

## What leaves the computer
- **Exchange rates:** requests for public rates. No personal data.
- **Card lookup (optional, needs your key):** the card name is sent to Anthropic. Results are drafts you approve.
- **Bank sync (optional):** with SimpleFIN Bridge connected, the server downloads your balances and transactions from SimpleFIN once a day (read-only). Your bank sign-ins are given to SimpleFIN and its data provider MX, never to this app. The app keeps SimpleFIN's access key in `DATA_DIR/profiles/<id>/simplefin.json`, outside the database, its history and its backups. SimpleFIN reported a 4-hour incident at MX on May 28, 2026, in which up to 39 users could see each other's data.
- **Backups (home server):** an encrypted copy each night goes to the folder you choose, which Google Drive (or another sync client) uploads. Without your backup passphrase the files can't be read.
- **Next.js usage statistics:** the framework collects anonymous statistics by default. Turn them off with `npx next telemetry disable`.

## Known gaps
- **The live databases aren't encrypted.** Turn on disk encryption: FileVault on macOS, BitLocker or Device encryption on Windows.
- **On your computer, there's no sign-in** unless you set a passcode (`npm run passcode`). Lock the screen.
- **Synced folders** aren't built for a database that's open. Keep `DATA_DIR` outside OneDrive, iCloud Drive, Dropbox and Google Drive while the app runs. The nightly backup is the copy that belongs in a synced folder.
- **Package advisories:** `npm audit` reports 4 moderate findings (as of December 2026), from an old `esbuild` inside the database migration tool. It's a development tool, not part of the running app. `npm audit fix --force` would make breaking changes, so it hasn't been applied.

## Backups
- **Home server:** set `BACKUP_DIR` and `BACKUP_PASSPHRASE` for an encrypted backup of every profile each night, into a folder Google Drive for desktop syncs. Each one is checked by restoring it right after writing it. See [Run as a home server](home-server.md#backups). `npm run backup` makes one now on any computer.
- **Otherwise:** copy the whole data folder while the app is closed. Saved copies (restore points) live inside the same folder, so they don't replace a backup if the disk is lost.
