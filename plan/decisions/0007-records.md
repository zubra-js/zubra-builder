# 0007: Records: what an app keeps

*Status: accepted, 2026-12-07. Follows ADR 0005 (forms) and ADR 0006 (the helper); builds ADR 0003 S2.3's test copy for the apps the Builder makes.*

## Context

A made app's form answered, but kept nothing, and no page could show what was sent. Its own guidance was "Your code: save it". The helper (ADR 0006) refused to start an app that keeps data until it could start it on a test copy.

A person who knows JavaScript needs a first way to keep data that they can read and change. It shouldn't need a database server, and trying the app in the Builder should never change its real data.

## Decisions

1. **A records module per kind of record**, `records/<name>.js` (`messages`, `orders`), plain JavaScript (`src/core/records.js`):
   - `fields` lists what each record holds. `all()` returns every record. `add(values)` keeps one, with an `id` and when it was `added`.
   - They live in `<DATA_DIR>/<name>.json`, else `data/<name>.json`.
   - Writes are one at a time, and each is written beside the file and renamed into place, so a crash never leaves half a file.
   - Only server code imports a records module: a form's `'use server'` function, or a page's `load`. The compiler drops it from the browser's module.
   - The module is the person's own code, to change: a database instead, say.
2. **New… makes them:**
   - A form with **Keep what is sent, as records named** `messages` adds each send in its server function, after the checks: `await messages.add({ name, message })`. If `records/messages.js` isn't there, it is made in the same change (one undo step).
   - A page with **It shows records** reads them in its `load` (`records: await messages.all()`) and lists them, newest first. With no records, it says "No messages yet." The records it offers are the modules the app's components import.
3. **A new app declares where its data is.** Its `package.json` has `"zubra": { "data": "DATA_DIR" }`. Its `.gitignore` leaves `data/` out. Its `records/` folder starts with a README, and `npm run dev` restarts when a records module changes.
4. **The test copy** (ADR 0003 S2.3, ADR 0006 decision 5):
   - When the helper runs `dev` or `start` for an app that declares `DATA_DIR`, it copies `data/` to a new temporary folder and sets `DATA_DIR` to it.
   - The app's real records are never written. The copy is thrown away when the run ends: stopped, finished, or the helper ending.
   - **Run** says so on those actions.
   - An app that keeps data somewhere else (a database package, a `migrate` script) is still not started.

## Not decided here

- Editing or deleting records from the app's pages. The module is the place to add `remove` or `update`.
- A real database. The module's interface (`all`, `add`) is the seam to put one behind.
- Keeping the test copy between runs.
