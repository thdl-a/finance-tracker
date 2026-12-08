# Troubleshooting

Find the symptom, try the fix, and escalate if it doesn't work.

## Install and start

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `node` is "not recognized" or "command not found" | Node.js isn't installed, or the terminal was opened before installing it | Install Node.js 26, then open a new terminal |
| `EBADENGINE` warnings, or the setup script says a newer Node is needed | Old Node.js version | `node -v`; install the version in `.nvmrc` |
| "Port 3000 is in use" | Another program, or a second copy of the app | Close it, or use `npm run dev -- --port 3001` |
| "You can access the existing server at http://127.0.0.1:3000" and the new one exits | The app is already running from this folder. Only one development server can run per folder | Use the one that's open, or stop it (the message gives the process number) |
| `npm ci` fails with network or certificate errors | No internet, or a company proxy | Check the connection; ask the network team for the proxy settings npm should use |
| Windows: "running scripts is disabled on this system" | PowerShell execution policy | Use the manual steps in [Set up on Windows](setup-windows.md) |

## Using the app

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| A change was a mistake | n/a | **Undo** in the sidebar, or History & saved copies for older changes |
| Many things are wrong at once | Bad import or bulk edit | History & saved copies → **Saved copies** → Restore. The current state is saved first, so a restore can be undone |
| A profile was deleted | n/a | Profiles page: restore it from the trash |
| A bank CSV isn't recognized | That bank's layout has no preset | On Import spending, choose the manual column mapping |
| Exchange rates are marked old | The rate service can't be reached | Nothing to do: the last good rate is shown until it's back |
| Card lookup asks for a key | No `ANTHROPIC_API_KEY` | Optional feature. Add the key to `.env.local` and restart |
| Data differs between two computers, or the sync folder has "conflicted copy" files | Both computers had the app open on a synced folder | Close the app on both. Keep the newer database file, then use one computer at a time |

## When to escalate
Open a GitHub issue with:
- operating system and version, and `node -v`;
- the exact error text;
- the steps that lead to it, and what you expected.

**Never attach the data folder or `.env.local`.** They contain financial data and keys. Reproduce the problem with the demo profile instead (`npm run seed:demo`).
