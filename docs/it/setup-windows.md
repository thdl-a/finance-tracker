# Set up on Windows

**Time:** about 5 minutes. **Admin rights:** only if Node.js needs installing.

## Before you start
- Node.js 26 or newer (`node -v`). Install it from [nodejs.org](https://nodejs.org), then open a **new** terminal window so it's found.
- Git, and an internet connection for the first install.

## Scripted setup (PowerShell)
```powershell
git clone https://github.com/thdl-a/finance-tracker.git
cd finance-tracker
.\scripts\setup.ps1 -Demo
```
| Option | Effect |
| --- | --- |
| `-Demo` | Adds a fictional profile to explore (it only ever replaces that profile) |
| `-NoStart` | Installs without starting the app |
| `-Port 3001` | Uses another port |

If Windows says **"running scripts is disabled on this system"**, that is the PowerShell execution policy. Don't change it on a managed PC without approval; use the manual steps below.

## Manual setup (Command Prompt)
```bat
npm ci
copy .env.example .env.local
npm run dev
```

## Check it worked
1. Open <http://127.0.0.1:3000>.
2. Create a profile (or pick the demo one). The Dashboard loads without errors.

## Day to day
- Start: `npm run dev`. Stop: `Ctrl+C`.
- The app listens on this computer only. Other devices can't reach it.

Problems: see [Troubleshooting](troubleshooting.md).
