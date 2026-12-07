# S2: Run, through the local helper: evidence

*2026-12-07, branch `s2-helper`, stacked on `w2-guided-start`. The decision record is [ADR 0006](../decisions/0006-local-helper.md), and the plan is ADR 0003 (S2.1 to S2.3).*

## What it does

- `npm run helper -- <folder>` starts `helper/main.js` (no dependencies) on one folder. It prints a link with the pairing in its `#fragment`.
- In the Builder, **Run** pairs with it (by the link opened, or pasted) and lists the folder's own actions. Each action asks the first time, showing what it runs.
- **Run** shows the output. Once the app answers, it shows the app's address and **Open the app**, which opens it in its own window. The Map's **See it running** opens a page's own address there. **Stop** ends it, and everything it started.

## The proof

**A made app, from nothing installed.** The helper's API was driven as the Builder drives it, on a folder `New app…` wrote (two pages and a contact form):

```text
hello: helper-app same: true actions: install, dev, start
install, unconfirmed: 409 (confirm first)
install: done; node_modules/@zubra: actions, compiler, router, runtime, server
dev: ready http://localhost:53329/        ("@zubra/server: development mode")
GET /contact: Contact | form: true
form: 200 {"message":"Thank you: it was sent."}
after stop: stopped
```

**`test/helper.test.js`** (Node, real sockets, 14 tests):
- **Refused requests.** Each of these is refused with the right code, and a refused origin gets no CORS headers:
  - another Host (421);
  - another origin, a missing one, or `null` (the preview's) (403);
  - a wrong token, a lower-case `bearer`, or none (401);
  - a form's content type (415);
  - GET (405);
  - a body that isn't JSON (400), or is over 16 KB (413).

  The preflight answers only the Builder.
- **Fixed actions.** Only the folder's fixed actions run: `deploy`, `postinstall`, a command, or `../x` gets 400. Another folder's fingerprint lists nothing and runs nothing.
- **Confirmation and the child.** The first run is confirmed. The child's environment has neither the helper's own canary setting nor the folder's `.env` `SECRET`, and its lines are capped.
- **The app.** It gets a port, is ready when it answers, and the colour codes are dropped from its output. Only one app runs at a time. Stop ends it, and the grandchild a script started stops too.
- **Changes after start.** A script changed since start isn't run. When the Builder goes quiet the run stops, and closing the helper stops everything.
- **Fingerprints.** The Builder's fingerprint (`src/app/helper.js`, WebCrypto) and the helper's agree on a folder, a byte-order mark included, and differ for another.
- **After the security review:**
  - a `pretest` added after start doesn't run;
  - a changed `.npmrc` stops every run;
  - an app that keeps data is blocked, whether shown by `node:sqlite` in a file, a `.db` file, or a database package added after start;
  - an app that takes connections and never answers is probed one connection at a time (at most 6 in 4.5 s), and starts with `HOST=127.0.0.1`;
  - `killAll` stops what runs.

**`e2e/run.spec.js`** (browser, 5 tests):
- **The pasted link.** It lists 5 actions, with no `deploy`. The first run shows its script and waits for the yes. The app answers. **Open the app** opens a popup at its address, and nothing is framed. Stop takes the app away.
- **Another folder** gets "not on the folder open here".
- **The link opened** where the Builder is: paired, the token taken out of the address and kept in the tab.
- **A link that isn't the helper's** says so.
- **See it running** on the Map opens `<app>/menu` in a popup, and goes once the app is stopped.

```text
npm test                         → 112 / 112
npx playwright test (×3)         → 234 / 234   (78 tests)
```

## The security review

ADR 0003 asks for one before S2.2 merges. It looked at three areas: the network, the processes, and the Builder's side. Seven findings were confirmed, and all are fixed with tests:
1. The readiness probe doubled itself on each timeout against an app that never answers, until sockets ran out and the helper crashed. Now there is one retry per probe.
2. `npm run` also runs `pre`/`post` scripts, and the folder's `.npmrc`, which were never shown or pinned. Scripts now run with `--ignore-scripts`. The `.npmrc` is pinned, and the confirmation says when there is one.
3. The made app listened on every interface. It now listens on `127.0.0.1` unless `HOST` says otherwise, and the helper sets `HOST=127.0.0.1`.
4. Vite moved off 5173 when the port was busy, so the link could go to another app. Vite is now held to 5173 (`strictPort`).
5. The data guard was worked out once, at start, and missed `node:sqlite`. It is now worked out for every request, from files, folders and code.
6. Apps outlived a helper that ended other than by Ctrl+C. Now SIGHUP, any exit (`killAll`), and npm's own exit all end the tree.
7. Finished runs were kept for the helper's whole life. The last 20 are kept.

These were refuted as not exploitable beyond the trust the person already gives:
- the token in the browser's saved history;
- a link that pairs without asking;
- the race between a pinned script and npm reading it again.

## Limits

- An app that keeps data isn't started. That waits for ADR 0003's test copy.
- Only Chromium (the File System Access API), and only on the machine the helper runs on.
