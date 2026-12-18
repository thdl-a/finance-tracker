# Run as a home server (Windows + Tailscale)

Run the app on an always-on Windows PC and open it from your phone and laptop, privately, from anywhere.

- **Private:** Tailscale Serve shares it only with devices signed in to your tailnet, over HTTPS. It is never on the public internet; never use `tailscale funnel` for it.
- **Signed in:** a passcode is required on every device.
- **Always on:** a startup task runs it whether or not you're signed in to Windows, and restarts it if it stops.
- **Safe updates:** you push from your laptop and the PC deploys within 10 minutes. Before a deploy it copies every database aside, and it rolls back if the new version doesn't start.
- **Backed up:** every night, encrypted, into a folder Google Drive for desktop syncs.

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
```
This builds the app, starts it and checks that it answers. The first build takes a few minutes. The build log is in `C:\Finance\logs\build-*.log`. Then set the passcode (8+ characters) in the release folder named in `C:\Finance\current.txt`:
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
- [ ] Backups are set up and you have restored one as a test (next section).
- [ ] If you use bank sync: balances match your bank apps after the first sync, and the next morning's sync shows on the Bank sync page.

## Backups
Every night the app saves an encrypted copy of every profile into a folder that Google Drive for desktop syncs, so your data survives losing the PC.

- **What's in it:** the profile list and each profile's database. Not the passcode (set it again after a restore), bank-sync secrets or restore points.
- **Encrypted:** with your backup passphrase (AES-256-GCM, key from scrypt). Google, or anyone who gets the file, can't read it. **Neither can you without the passphrase:** there is no reset.
- **Checked:** each backup is read back, decrypted and compared with the data before it counts as done. A failed one is deleted and retried an hour later.
- **When:** after `BACKUP_HOUR` (default 2, that is 2 a.m.) each night. If the PC was off or the app stopped, it runs once the app is back (within a minute of the first request).
- **Kept:** the 30 newest, plus the newest of each of the last 12 months. Older ones are deleted.

### Set up
1. **Make a folder outside `DATA_DIR`**, e.g. `C:\Users\you\FinanceBackups`. The app refuses a folder inside `DATA_DIR`. Never sync `DATA_DIR` itself.
2. **Sync it:** in Google Drive for desktop, open Settings › Preferences › *My Computer* › *Add folder*, choose `C:\Users\you\FinanceBackups` and pick *Sync with Google Drive*. It shows up on drive.google.com under *Computers*.
3. **Choose a passphrase** and save it in your password manager **first**: 12 or more characters, for example five random words. Don't use `#`, `$`, quotes or backslashes (settings files would change them).
4. **Settings:** add to `C:\Finance\shared\.env.local`:
   ```
   BACKUP_DIR=C:\Users\you\FinanceBackups
   BACKUP_PASSPHRASE=your five random words here
   BACKUP_HOUR=2
   ```
5. **Restart the app** so it reads them: `Stop-ScheduledTask "Finance server"; Start-ScheduledTask "Finance server"`.
6. **Back up once now** and check it. The release folder has its own copy of the settings, refreshed at each deploy, so copy them in first:
   ```powershell
   cd C:\Finance\releases\$(Get-Content C:\Finance\current.txt)
   Copy-Item C:\Finance\shared\.env.local .env.local -Force
   npm run backup
   ```
   It prints the file name and a fingerprint (digest) per profile. *History & saved copies* in the app shows the last backup, or what went wrong. The server log `app-*.out.log` has a `[backup]` line for each one.

### Restore
Test this once now, so you know the passphrase works. In the release folder (as above; a backup restores on the same app version or a newer one):
```powershell
npm run backup:restore -- C:\Users\you\FinanceBackups\finance-backup-YYYY-MM-DD_HHmmss.fbk C:\Users\you\FinanceRestore
```
It asks for the passphrase (or uses `BACKUP_PASSPHRASE` from the settings), writes only into a new or empty folder (never into `DATA_DIR`), and checks every file against the backup. Then compare the copy with the live data:
```powershell
npm run profile -- fingerprint
$env:DATA_DIR = "C:\Users\you\FinanceRestore"; npm run profile -- fingerprint; Remove-Item Env:DATA_DIR
```
The same digest for each profile means the same data. Anything changed since the backup changes the digest too, so for this test restore the backup you just made. Then delete the test folder (`Remove-Item -Recurse C:\Users\you\FinanceRestore`): it isn't encrypted.

**To bring data back for real** (new PC, lost disk): install as above, restore into a new folder, set `DATA_DIR` in `C:\Finance\shared\.env.local` to that folder, copy the settings into the release folder (as in step 6), set the passcode again (`npm run passcode`) and restart the app.

**Changing the passphrase:** new backups use the new one; older backups still need the old one. Keep the old one in your password manager for a year, until those have been deleted.

## Bank sync
SimpleFIN Bridge brings in balances and transactions once a day. Set it up on the home server only: SimpleFIN allows about 24 requests a day per connection, and a second computer syncing would use them up and add the same data twice.

1. **SimpleFIN:** sign up at bridge.simplefin.org (about $15 a year), connect your banks there, then under *Apps* create a new connection and copy its setup token. A setup token works once.
2. **In the app:** *Bank sync* in the sidebar › paste the token › *Connect*.
3. **Match accounts:** for each bank account, choose which of your accounts it feeds, or *Don't sync*. Leave *Transactions from* blank to start the day after your last CSV import, so nothing is counted twice.
4. **Preview**, and check against your bank's app: balances (a card shows what you owe as a positive number), and spending as positive amounts. If a card or account shows the wrong way round, tick *Flip signs* and preview again. If transactions look wrong, untick *Bring in transactions* for that account: its balance still syncs.
5. **Save and sync.** The first sync is one entry in *History*, and can be undone there.
6. **Every day:** add to `C:\Finance\shared\.env.local`, then restart the app:
   ```
   SIMPLEFIN_AUTO_SYNC=on
   SIMPLEFIN_SYNC_HOUR=7
   ```
   The server log has a `[bank-sync]` line for each sync. *Sync now* on the Bank sync page works at most once an hour.

- **The access key** is kept in `DATA_DIR\profiles\<id>\simplefin.json`, readable only by your account. It isn't in backups: after restoring onto a new PC, create a new setup token and connect again.
- **To stop:** *Disconnect* on the Bank sync page, and remove the app's connection at bridge.simplefin.org.
- **If a bank needs you to sign in again,** SimpleFIN's message shows on the Bank sync page. Fix it at bridge.simplefin.org.

## Day to day
| Task | How |
| --- | --- |
| Update the app | On your laptop: merge to `main`, push, wait for CI to pass, then `npm run deploy`. The PC deploys within 10 minutes. |
| See what happened | `C:\Finance\logs\deploy-<month>.log`, `server-<month>.log`, `app-*.err.log` |
| Deploy now | `powershell -ExecutionPolicy Bypass -File C:\Finance\repo\scripts\windows\deploy.ps1` |
| Restart the app | `Stop-ScheduledTask "Finance server"; Start-ScheduledTask "Finance server"` |
| Change the passcode | In the current release folder: `npm run passcode` (signs out every device) |
| Reset a forgotten profile PIN | In the current release folder: `npm run profile -- reset-pin "Name"`. The next person to open that profile chooses a new PIN |
| Back up now | In the current release folder: `npm run backup`. The last nightly backup is shown on *History & saved copies*. |
| Undo a bad update | Deploys roll back on their own if the new version doesn't start. Otherwise, the database copies from before each deploy are in `DATA_DIR\deploy-backups\`, and `npm run profile -- snapshots <id>` lists restore points. |

## How a deploy works
1. The "Finance deploy check" task looks at the `production` branch every 10 minutes. A commit only deploys when **all of its GitHub CI checks passed**.
2. It builds the commit in `C:\Finance\releases\<commit>` while the current version keeps serving.
3. It stops the server and copies `profiles.json` and every `finance.db` to `DATA_DIR\deploy-backups\`.
4. It runs migrations (each profile also gets a restore point), switches `current.txt`, starts the server and waits for `/api/health`.
5. If anything after the stop fails, it puts the databases back, switches to the previous release and restarts it. That commit isn't retried; push a fix.

To test a rollback, run `deploy.ps1 -TestRollback`. It does a full deploy, then rolls back on purpose.
