# W7 evidence: run recipes

[ADR 0011](../decisions/0011-run-recipes.md).

## Before

The owner's own production app, a private one, opened in the Builder:
- TypeScript run by Node 26;
- one SQLite file named by a setting;
- 140+ migrations;
- 230 components in 50+ features.

Run listed its actions, with "Run it as it would run for real" turned off:

```text
It keeps data (a migrate script) somewhere the helper can't copy: it starts an app only on a test copy of its data.
```

Nothing said what would let it run. It needs three things: its `migrate` run first, the setting that names its database file, and one secret.

## After

The helper was started with a recipe file kept outside the app's repository (`--recipe`). The Builder was driven in Chromium, on a copy of the app's tracked files, with its installed packages:

```text
start, before running   It runs on a test database of its own (…_DATABASE_PATH names it), never yours: … First: npm run migrate.
the confirmation        This runs npm run start, which is node bin/serve.ts … First, in order: npm run migrate, which is
                        node bin/migrate.ts. On a test database of the helper's: …_DATABASE_PATH names it, never your own.
the output              > npm run migrate … Applied 0001-… (every migration) … > npm run start …
                        "… is listening on port 62149." "Nobody has an account yet. Set up the first admin here: http://localhost:62149/…"
the Run view            running, and answering   http://localhost:62149/   [Open the app] [Stop]
the setup link          "Set up …": the first admin made on the test database, signed in, its Home page
Stop                    the app no longer answers; nothing left running
```

The test database was in the helper's temporary folder, never the app's. It was removed with the helper (Ctrl+C or a closed terminal; a force-killed helper leaves it in the temporary folder).

## Tests

- `test/helper.test.js` (+3, 19 in all):
  - a recipe's problems, in words;
  - an app whose data is one file:
    - `migrate` first;
    - a test database outside the app;
    - kept between runs, gone with the helper;
    - the app's own `.db` untouched;
    - its secret made up;
  - a recipe file:
    - a failing step stops the app being started;
    - a changed step isn't run;
    - `pg` still blocked, a SQLite package allowed.
- `e2e/run.spec.js` (+1): the Builder's Run view shows an action's test database and its first steps, and the confirmation lists them. The run shows `> npm run migrate`, and the app answers from its test database.

## The review

Three reviewers looked at the change: security, the run's lifecycle, and the Run view and tests. Each finding was tested by a skeptic: 6 confirmed (4 distinct), all fixed; 2 refuted.

- **The recipe in package.json wasn't pinned.** After `start` was confirmed, package.json's `"zubra"` could change to name another setting. Then `migrate` and the app ran with the confirmed setting unset, so an app that falls back to a default path would reach its own database. A reviewer reproduced this. Now a recipe changed since the helper started stops the run: start the helper again.
- **A script changed while an earlier step ran was used.** The check ran once, before `migrate`, which can take minutes. Now each step is checked again as it starts.
- **Secrets were made up again for each run, though the test database was kept.** Whatever the app signed or sealed with them stopped working in the next run. Now they are kept with the test database.
- **A blocked action still listed what would run first.** Now it doesn't. A test that would have passed with the database inside the app's folder now checks the path is absolute and in the helper's folder.
