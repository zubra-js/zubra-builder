# 0006: Run: the local helper

*Status: accepted, 2026-12-07. Builds ADR 0003's S2.1 to S2.3 (decisions 4 and 5) for the apps the Builder makes. Amends ADR 0003 decision 5 where marked.*

## Context

An app made with the Builder (ADR 0005) needs two commands to run, `npm install` and `npm run dev`. Until it runs:
- its forms can't be sent;
- its pages' `load` isn't run;
- the person can't see it as people will.

The Builder's preview never runs server code (ADR 0001, decision 5). ADR 0003 planned a local helper for this, and the owner chose it: a separate Node process, on 127.0.0.1 only.

## Decisions

1. **`helper/main.js`, with no dependencies, started by the person on one folder:** `npm run helper -- <folder>`.
   - Choosing the folder at the terminal is the trust decision. The helper's banner says it runs that folder's own code.
   - It prints a link to the Builder with the pairing in its `#fragment`: a 32-byte token and the port. The fragment never reaches a server. The Builder takes it out of the address bar and keeps it in the tab's `sessionStorage`.
   - The link can also be pasted into **Run**.
   - Opening the link where the Builder is already open changes only the fragment. That pairs too.
2. **Every request is refused unless it passes all of ADR 0003 decision 5's checks.** `Host` must be the helper's (else 421), and `Origin` must be exactly the Builder's (else 403, with no CORS headers). The `Authorization: Bearer` token is compared in constant time (else 401). The body must be JSON (else 415), sent by POST (else 405), at most 16 KB, and one object. There are no GET endpoints. The only routes are `/hello`, `/run`, `/output` and `/stop`.
3. **The folder must match.** The Builder sends the fingerprint of the folder it has open: a SHA-256 of `package.json`'s text and the names at the folder's top, leaving out dot-names and `node_modules`. The helper compares it with its own folder's, now. Another folder lists nothing and runs nothing.
4. **Fixed actions, pinned when the helper starts.**
   - `install` is `npm install --ignore-scripts`. **Amends decision 5**, which had no install: a made app needs it, and no package's install script runs.
   - The rest are the folder's own `dev`, `start`, `test`, `check`, `typecheck` and `lint` scripts. **Amends decision 5:** `dev` is added, since it is what the Builder tells people to run.
   - The browser names an action and never sends a command. A script changed since the helper started isn't run.
   - Each action's first run is confirmed in **Run**, which shows the script it runs.
5. **An app that keeps data isn't started yet.** A known database package in its dependencies, or a `migrate` script, means `dev` and `start` are listed but blocked, and say why. **Amends decision 5:** ADR 0003's scratch databases ("test copy") come later. Until then, no app is started against data that may be real.
6. **Children:**
   - They run as `node <npm-cli.js>`, with no shell.
   - Their environment is an allow-list of system settings, plus `PORT` for an app. Nothing of the helper's own environment beyond that, and never `.env`.
   - Their output is plain text: colours and control characters dropped, lines capped at 2,000 characters, and the last 1,000 lines kept.
   - **Stop** ends the whole tree: `taskkill /T /F` on Windows, or the process group elsewhere.
   - Runs stop when the Builder hasn't been heard from for two minutes (it calls every 30 seconds while paired, and every 0.6 seconds while following a run), and when the helper stops.
   - One app at a time.
7. **The app opens in its own window, never in the Builder** (ADR 0003, decision 2). An app is ready when it answers on its port; then **Run** shows its address and **Open the app**. On the Map, **See it running** opens a page's own address in it. A page with a `:param` opens the app's home, and says so.

## Residual risks

These are as ADR 0003 states them:
- Anyone who can read the terminal, or this tab's storage, has the token. That is the same trust as the user account.
- The scripts are the project's own code, and starting the helper on a folder is the decision to run them.
- `npm install` fetches packages from the registry. Their install scripts don't run, but their code runs when the app starts.
