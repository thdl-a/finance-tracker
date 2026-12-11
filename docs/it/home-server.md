# Run as a home server (Windows + Tailscale)

Run the app on an always-on Windows PC and open it from your phone and laptop, privately, from anywhere.

- **Private:** Tailscale Serve shares it only with devices signed in to your tailnet, over HTTPS. It is never on the public internet; never use `tailscale funnel` for it.
- **Signed in:** a passcode is required on every device.
- **Always on:** a startup task runs it whether or not you're signed in to Windows, and restarts it if it stops.
- **Safe updates:** you push from your laptop and the PC deploys within 10 minutes. Before a deploy it copies every database aside, and it rolls back if the new version doesn't start.

Placeholders below: `your-pc` is the PC's name in Tailscale, `your-tailnet` your tailnet's name, `you` your Windows user name.

**Time:** about 45 minutes the first time. **Admin rights:** yes, once (to register the startup tasks).

## 1. Prepare the PC
1. **Node.js 26 and Git:** in a new terminal, `node -v` should print v26 and `git --version` a version.
2. **Never sleep:** Settings › System › Power › Sleep: *Never* (the screen may turn off).
3. **Long paths:** in an admin PowerShell, then open a new window:
   ```powershell
   New-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem -Name LongPathsEnabled -Value 1 -PropertyType DWORD -Force
   git config --system core.longpaths true
   ```
4. **Time zone:** `node -e "console.log(new Date().toString())"` shows your local time. The app's "today" (due dates, paydays) is the PC's date.
5. **Encryption:** turn on Device encryption or BitLocker if offered (Settings › Privacy & security). The databases aren't encrypted by the app.

## 2. Tailscale
In the PC's Tailscale tray menu or the [admin console](https://login.tailscale.com/admin):
1. **Machine name:** if it contains your name or anything personal, rename it now (Machines › your PC › Edit machine name). With HTTPS on, the name is **published in public certificate logs**.
2. **Key expiry:** Machines › your PC › ⋯ › *Disable key expiry*.
3. **Run unattended:** tray › Preferences › *Run unattended*, or `tailscale set --unattended=true`. Without it, the PC leaves the tailnet when you sign out of Windows.
4. **MagicDNS and HTTPS Certificates:** both on, under DNS.

Using the PC as an exit node at the same time is fine.

## 3. Install
In PowerShell **as administrator**:
```powershell
cd $env:TEMP
git clone https://github.com/thdl-a/finance-tracker.git finance-setup
cd finance-setup
powershell -ExecutionPolicy Bypass -File .\scripts\windows\install-server.ps1 -DataDir C:\Users\you\FinanceData
```
This creates `C:\Finance`, your settings file and the two scheduled tasks ("Finance server" and "Finance deploy check"). It doesn't start anything yet. To try it with demo data first, use `-DataDir C:\Users\you\FinanceDemo`, and later change `DATA_DIR` in the settings file.

## 4. Settings
Open `C:\Finance\shared\.env.local` in Notepad and set:
```
DATA_DIR=C:\Users\you\FinanceData
ALLOWED_HOSTS=your-pc.your-tailnet.ts.net
```
Copy over any keys you use on your laptop (`ANTHROPIC_API_KEY`, `FX_*`). Only your account can read this file.

## 5. First deploy and passcode
```powershell
powershell -ExecutionPolicy Bypass -File C:\Finance\repo\scripts\windows\deploy.ps1 -Ref main
Start-ScheduledTask -TaskName "Finance server"
```
The first build takes a few minutes. The build log is in `C:\Finance\logs\build-*.log`. Then set the passcode (8+ characters) in the release folder named in `C:\Finance\current.txt`:
```powershell
cd C:\Finance\releases\$(Get-Content C:\Finance\current.txt)
npm run passcode
```
For a demo trial, also run `npm run seed:demo` there.

## 6. Share it on your tailnet
```powershell
tailscale serve --bg http://127.0.0.1:3000
tailscale serve status
```
Open `https://your-pc.your-tailnet.ts.net` on your phone. Sign in with "Remember this device" ticked, then Chrome › ⋮ › *Add to Home screen*.

## 7. Checks before you rely on it
- [ ] The phone loads the app over HTTPS, and **saving a form works** (e.g. rename a profile).
- [ ] On your phone's mobile data, with Wi-Fi off, it still loads.
- [ ] **Restart the PC and don't sign in.** After a couple of minutes the phone can still open it.
- [ ] On the PC itself, `http://127.0.0.1:3000` also works (with the passcode); any other name for the PC, such as its LAN IP, shows "This address isn't allowed".

## Day to day
| Task | How |
| --- | --- |
| Update the app | On your laptop: merge to `main`, push, wait for CI to pass, then `npm run deploy`. The PC deploys within 10 minutes. |
| See what happened | `C:\Finance\logs\deploy-<month>.log`, `server-<month>.log`, `app-*.err.log` |
| Deploy now | `powershell -ExecutionPolicy Bypass -File C:\Finance\repo\scripts\windows\deploy.ps1` |
| Restart the app | `Stop-ScheduledTask "Finance server"; Start-ScheduledTask "Finance server"` |
| Change the passcode | In the current release folder: `npm run passcode` (signs out every device) |
| Undo a bad update | Deploys roll back on their own if the new version doesn't start. Otherwise, the database copies from before each deploy are in `DATA_DIR\deploy-backups\`, and `npm run profile -- snapshots <id>` lists restore points. |

## How a deploy works
1. The "Finance deploy check" task looks at the `production` branch every 10 minutes. A commit only deploys when **all of its GitHub CI checks passed**.
2. It builds the commit in `C:\Finance\releases\<commit>` while the current version keeps serving.
3. It stops the server and copies `profiles.json` and every `finance.db` to `DATA_DIR\deploy-backups\`.
4. It runs migrations (each profile also gets a restore point), switches `current.txt`, starts the server and waits for `/api/health`.
5. If anything after the stop fails, it puts the databases back, switches to the previous release and restarts it. That commit isn't retried; push a fix.

To test a rollback, run `deploy.ps1 -TestRollback`. It does a full deploy, then rolls back on purpose.
