# Data and security

## Where data lives
One folder (`DATA_DIR`, default `data/`) holds everything personal: the profile list, one SQLite database per profile, saved copies, and deleted profiles. There is no cloud account.

## Controls

| Risk | Control |
| --- | --- |
| Card numbers leaking | Only the last 4 digits are stored. Full numbers and security codes are never asked for |
| Personal data committed to Git | `data/`, `*.db`, `.env*`, imports and backups are ignored by Git |
| Secrets committed to Git | A secrets scan (gitleaks) runs on pushes to `main` and on pull requests |
| Other people on the network reaching the app | It listens on `127.0.0.1` (this computer) only |
| A bad change or update | Every save can be undone. A full copy is made automatically before a database update and before a restore (the newest 20 are kept) |
| Accidental profile deletion | Deleted profiles go to a trash and can be restored |
| Uploaded bank files lingering | CSV files are read in memory and not saved; only the transactions are stored |

## What leaves the computer
- **Exchange rates:** requests for public rates. No personal data.
- **Card lookup (optional, needs your key):** the card name is sent to Anthropic. Results are drafts you approve.
- **Backups (optional, home server):** encrypted with your backup passphrase before Google Drive syncs them. Without the passphrase they can't be read.
- **Next.js usage statistics:** the framework collects anonymous statistics by default. Turn them off with `npx next telemetry disable`.

## Known gaps
- **No encryption of the databases.** Turn on disk encryption: FileVault on macOS, BitLocker on Windows.
- **No sign-in.** Anyone using your computer account can open the app. Lock the screen.
- **Synced folders** are not built for two computers writing at once. Use one at a time.
- **Package advisories:** `npm audit` reports 4 moderate findings (as of December 2026), from an old `esbuild` inside the database migration tool. It is a development tool, not part of the running app. `npm audit fix --force` would make breaking changes, so it hasn't been applied.

## Backups
Saved copies live inside the data folder, so they are not a substitute for a backup if the disk is lost.

- **Home server:** set `BACKUP_DIR` and `BACKUP_PASSPHRASE` for an encrypted backup of every profile each night, into a folder Google Drive for desktop syncs. See [Run as a home server](home-server.md#backups). `npm run backup` makes one now on any computer.
- **Otherwise:** copy the whole data folder while the app is closed.
