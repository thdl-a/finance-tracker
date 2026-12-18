# 0011. A 4-digit PIN per profile, locked after 5 minutes without use

Status: accepted

## Context
More than one person uses the app on the home server (ADR 0010), with one shared passcode. Each person's finances are in their own profile (ADR 0001), but anyone signed in could open any profile. The owner wants each profile closed to the others: a 4-digit PIN, locking after 5 minutes.

## Decision
- **Who needs one:** every profile, except the made-up demo profile (`demo: true`, set by `npm run seed:demo`). A profile without a PIN can't be opened until someone chooses one (typed twice); a new profile chooses its PIN right after it's created.
- **Storage:** the PIN's scrypt hash, a random signing secret and a generation number sit with the profile in `profiles.json`. The PIN itself is never stored.
- **Unlocking:** entering the PIN sets an HMAC-signed cookie for that one profile, valid 5 minutes. The proxy moves it on with every request, and an open page pings `/api/keep-alive` once a minute while someone is using it. So the profile stays open while in use and locks when left alone, even with the browser closed.
- **Locking:** after 5 minutes without taps, keys or scrolling, the page locks the profile and shows the PIN screen. Switching to another profile, pressing Lock, and signing out lock too. Changing or resetting the PIN locks it in every browser (the generation changes).
- **What a locked profile shows:** its name and colour only. Every page that reads data goes through `requireProfile()`, which sends a locked profile to `/unlock`. The sidebar shows no Undo for it.
- **Changes need it open:** rename, copy, delete and change PIN check that the profile is unlocked. Bringing back or erasing a deleted profile asks for its PIN.
- **Wrong PINs:** after 3 in a row, the next try waits 30 seconds, doubling each time up to an hour. During a wait nothing is checked, so guessing faster doesn't help.
- **Forgotten PIN:** on the computer that runs the app, `npm run profile -- reset-pin "Name"`. The next person to open the profile chooses a new one.

## Consequences
- This keeps people out of each other's profiles in the app. It doesn't encrypt anything: someone who can read the data folder on the PC can read every profile, and could work out a 4-digit PIN from its hash. The `lock` field in `profiles.json` stays reserved for database encryption with a passphrase.
- The shared passcode still guards the whole app; a PIN is a second, per-person step.
- Browser tests get the unlock cookie from a fixture (`e2e/fixtures.ts`). `core-flow.spec.ts` and `pins.spec.ts` go through the PIN screens themselves.
