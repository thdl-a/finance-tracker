# Incident write-ups

Real problems found while building this app (not reports from outside users), written up as help-desk tickets.

## 1. Setup never moved to the second screen
- **Symptom:** saving the first screen of the setup wizard succeeded, but the wizard stayed where it was.
- **Investigation:** the record was in the database, so saving worked and the problem was the move to the next screen.
- **Root cause:** saving refreshed the page's data, which replaced the form before it could send the browser to the next screen.
- **Fix:** the server now sends the browser to the next screen as part of the save.
- **Prevention:** a browser test checks that each save lands on the following screen (`e2e/setup-inputs.spec.ts`).

## 2. Checking-account imports had no categories
- **Symptom:** every purchase from a checking-account file showed as "Everything else", so spending couldn't be broken down.
- **Investigation:** card exports include a category column; the checking exports the app supports don't.
- **Root cause:** the import relied entirely on the bank's category.
- **Fix:** categories are now guessed from the store name, and a correction is remembered for that store (`src/core/merchant-categories.ts`).
- **Prevention:** tests for the guessing rules and for a full checking import (`src/services/spending-analysis.test.ts`, `e2e/debit.spec.ts`).

## 3. Browser tests wouldn't start while the app was open
- **Symptom:** the test run failed before any test, with "You can access the existing server at http://127.0.0.1:3000".
- **Investigation:** the tests start their own server on a different port, so it wasn't a port clash.
- **Root cause:** only one development server can run per project folder.
- **Workaround:** run the tests from a copy of the code, leaving out the personal data folder, so the open app isn't touched.
- **Follow-up:** the first copy failed with "Module not found" because the bundled card list also lives under `data/`. Copy the files Git tracks there (`data/catalog/`) and nothing else from that folder.
