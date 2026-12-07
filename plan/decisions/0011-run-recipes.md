# 0011: Run recipes: apps whose data is a database file

*Status: accepted, 2026-12-07. Extends ADR 0006 (the local helper), decision 5's data guard, and ADR 0009 decision 5's made-up secrets.*

## Context

The helper starts an app only on test data. ADR 0006 knew one kind: a `data/` folder the app reads through `DATA_DIR`, copied for each run. Any other sign of data stopped the app:
- a database package;
- a `migrate` script;
- a migrations folder;
- a `.db` file;
- `node:sqlite`.

The apps the Builder writes pass. A real app the person already has didn't. Ours keeps everything in one SQLite file, named by a setting, and needs `migrate` run first and a secret set, so Run showed it as blocked and never started it. Nothing said why, or what would do.

## Decisions

1. **A run recipe** says how to run an app on test data:

   ```json
   { "data": { "file": "APP_DATABASE_PATH" }, "secrets": ["APP_SECRET"], "before": ["migrate"] }
   ```

   - `data`: `"DATA_DIR"` (ADR 0006's folder), or `{ "file": NAME }`: the setting NAME names the app's database file.
   - `secrets`: settings made up for each run of the app (ADR 0009 decision 5).
   - `before`: the app's own npm scripts, run first, in order, on the same test data.
2. **Where a recipe lives:** package.json's `"zubra"` field, as before, or a file kept anywhere and given to the helper: `npm run helper -- <folder> --recipe <file>`. A file means an app runs without any change to its repository. A file given wins over the field. It is read once, from the person's own terminal; the Builder's page never sends one.
   - A recipe is pinned when the helper starts, like the scripts. Change `"zubra"` after that, say to name another setting for the data file, and nothing runs until the helper is started again and the run confirmed again. A confirmed run never goes ahead with that setting unset, falling back to whatever the app does without it.
3. **`{ "file": NAME }` runs on a test database of the helper's.**
   - NAME is set to a file in a folder of the helper's own, never in the app's folder. The person's own value for NAME, wherever they keep it, is never read.
   - The file is made at the first run, and kept for the helper's later runs: an account set up in one run is there in the next. It goes when the helper stops.
   - The recipe's secrets are kept with it, made up once, so whatever the app signed or sealed with them in one run still works in the next. Other apps' secrets are made up for each run.
   - Its migrations, its `node:sqlite` and the `.db` files in its folder no longer stop it: they are the file's. A database that isn't one file (`pg`, `mysql2`, `mongodb`, …) still does. A SQLite package is allowed.
4. **`before` is held to the same rules as the app itself.**
   - Each step is an npm script of the app, run with `--ignore-scripts`.
   - It is pinned when the helper starts: a changed one isn't run. Each step is checked again just before it starts, since an earlier step can take minutes.
   - It is shown in the run's confirmation.
   - A step that fails stops the run, with the app not started. The output says which step failed.
   - A recipe that names a missing script, the app's own `dev` or `start`, or a setting that is the system's, Node's, npm's or the helper's, stops the app, with the reason shown.
5. **The output shows each step** (`> npm run migrate`, then `> npm run start`), so an app's own setup message, like a link to make its first account, is there to use.

## Not decided here

- **An app that listens on every address.** The helper sets `HOST=127.0.0.1`. An app that doesn't read it answers the network while it runs, on test data and made-up secrets. Only the app can change that.
- **Starting over with fresh test data without restarting the helper.**
- **Databases that aren't a file.** They need a test server of their own.
- **Settings that aren't secrets.** For example, a fixed value an app needs to start.
- **Writing a recipe from the Builder.** It would be guided by the settings the app's code reads.
