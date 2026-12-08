# Set up on macOS

**Time:** about 5 minutes. **Admin rights:** only if Node.js needs installing.

## Before you start
- Node.js 26 or newer (`node -v`). Install it from [nodejs.org](https://nodejs.org), or with `nvm install` if you use nvm.
- Git, and an internet connection for the first install.

## Scripted setup
```bash
git clone https://github.com/thdl-a/finance-tracker.git
cd finance-tracker
bash scripts/setup.sh --demo
```
| Option | Effect |
| --- | --- |
| `--demo` | Adds a fictional profile to explore (it only ever replaces that profile) |
| `--no-start` | Installs without starting the app |
| `--port 3001` | Uses another port |

The script checks Node and the port, installs the exact locked package versions, creates `.env.local` if there isn't one (it never overwrites yours), and starts the app. It stops at the first problem with a `SETUP FAILED` message saying what to do.

## Manual setup
```bash
npm ci
cp .env.example .env.local
npm run dev
```

## Check it worked
1. Open <http://127.0.0.1:3000>.
2. Create a profile (or pick the demo one). The Dashboard loads without errors.

## Day to day
- Start: `npm run dev`. Stop: `Ctrl+C`.
- The app listens on this computer only. Other devices can't reach it.

Problems: see [Troubleshooting](troubleshooting.md).
