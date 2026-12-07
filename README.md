# Zubra Builder

A visual editor for [Zubra](https://github.com/zubra-js/zubra) projects, built on [Zubra UI](https://github.com/zubra-js/zubra-ui). It opens a folder of `.zb` files, shows the project running, and turns what you do in the interface into readable edits to those files. You can open the project in your own editor at any point, and nothing in the output depends on the Builder.

**Status:** B0, the B1 spikes and B2 (component mode, the MVP) are done. See [`plan/roadmap.md`](plan/roadmap.md), the evidence in [`plan/evidence/`](plan/evidence/) and the decisions in [`plan/decisions/`](plan/decisions/).

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
```

Pick a Zubra UI component, or **Open folder…** to open a folder of `.zb` files (Chrome or Edge: the File System Access API).

**New app…** (or opening an empty folder) starts a whole app: say what it's called and which pages it has, see every file it will write and what each is for, then **Make the app**. It writes a frame around every page with a link to each, the pages, an error page, a Node server with Zubra's router, `package.json` and a README, as one undo step. To run it: `npm install`, then `npm run dev`, in that folder. ([ADR 0005](plan/decisions/0005-guided-start.md))

**Run** runs the open folder's app on this computer, through the Builder's local helper ([ADR 0006](plan/decisions/0006-local-helper.md)). In a terminal, in the Builder's folder:

```sh
npm run helper -- "path/to/your-app"
```

It prints a link: open it, or paste it into **Run**. **Run** then offers the folder's own actions: install its packages, run it while you work, its tests. Each one asks the first time. When the app answers, **Open the app** opens it in its own window, and the Map's **See it running** opens a page there.

- The helper only listens to this Builder, on this computer.
- It runs only those fixed actions, never a command from the browser, and never a package's install script.
- It stops everything when you press Ctrl+C, close its terminal, or close the Builder for two minutes.
- It starts an app only on test data, never yours. An app the Builder made reads `data/` through `DATA_DIR`, and runs on a copy of it. An app whose data is one database file (SQLite) needs a **run recipe**. The recipe says which setting names that file, which secrets to make up, and what to run first ([ADR 0011](plan/decisions/0011-run-recipes.md)). Give it in package.json's `"zubra"`, or in a file of your own, so the app's repository doesn't change:

  ```sh
  npm run helper -- "path/to/your-app" --recipe "path/to/recipe.json"
  ```

  ```json
  { "data": { "file": "APP_DATABASE_PATH" }, "secrets": ["APP_SECRET"], "before": ["migrate"] }
  ```

  The app then runs on a test database of the helper's. `migrate` runs on it first. It is kept between runs, and is gone when the helper stops.

Three views, at the top:

- **Map:** how the opened app is made, read from its files. Its pages grouped by the frame (layout) they open in, each with its address in plain words, who can see it, and the part of the app it belongs to. **Design this page** opens it. Nothing in the app is run or changed. ([ADR 0003](plan/decisions/0003-system-mode.md))
- **Design:** the component running, with an inspector for its props (below). A page runs inside the frames the router draws it in (its app's header and menu); **Show in its frame** turns that off.
- **Code:** the Workbench ([ADR 0004](plan/decisions/0004-workbench.md)).
  - Write the code in an editor; the preview and every compiler output follow what you type, before you save.
  - The outputs are server HTML, the element module, the standalone element, CSS, types, a page's server half, interface, manifest, editor data and the framework wrapper.
  - **Explain** says what each part of the file does in JavaScript terms.
  - **New…** makes a component, page, frame or form from a few answers. A page goes in the app's components folder, its link goes in the app's menu, and it can use the folder's building blocks (imported and placed), all as one undo step. A form posts what was typed to a `'use server'` function, checked again on the server, and shows its answer. A form can keep what is sent as records (`records/<name>.js`, a JSON file in `data/`), and a page can list them ([ADR 0007](plan/decisions/0007-records.md)). When the Builder runs the app, it uses a copy of `data/`. **New… → Sign-in for people** adds accounts (passwords hashed with scrypt, a signed session cookie), `/sign-in` and `/sign-up`; a page can then be for signed-in people or for the owner (the first account), who alone removes records ([ADR 0009](plan/decisions/0009-people.md)). Wrong passwords are limited, `/account` changes a password and signs out everywhere, and the owner's `/people` makes one-use links to set a new password, to hand over: there is no email ([ADR 0010](plan/decisions/0010-safer-sign-in.md)).
  - Ctrl+S saves, as one undo step.
  - The app's other files are there too: `server.js`, `package.json`, `records/*.js`, the README, its own JavaScript, CSS and JSON. Each says what it is for, and a JSON mistake shows at its line. Secrets (`.env`) are never listed. ([ADR 0008](plan/decisions/0008-other-files.md))

- **Select:** click anything in the preview. The inspector shows the tag, its file and line, and its props. The trail above it, or Escape, goes back up to the component; a click on the stage around the component selects it too.
- **Edit:** change a prop in the inspector. Each change is written back to the file as a minimal edit.
- **Undo and redo:** the buttons, or Ctrl+Z and Ctrl+Shift+Z (in a field with typing not yet written, Ctrl+Z is the field's own).
- **Variants:** **Show variants** adds an instance of the component for each value of each prop with a fixed set of values.
- **Use it:** the inspector ends with a snippet that imports and uses the component and, for a Zubra UI component, the `npx shadcn add` command that adds it to a project.

A component opened by name is an in-memory copy of Zubra UI; **Save as…** writes it to a file, and leaving the page with an edit not undone asks first.

A folder's components may import Zubra UI as a package (`import 'zubra-ui/components/x.zb'`): the preview reads it from the folder's `node_modules`, or uses the Builder's own Zubra UI if the folder has none.

## How it works

- **The file is the only source of truth.** Every action is a `{start, end, text}` edit on a `.zb` file.
  - The edit is made by the Builder's lossless scanner (`src/core/scanner.js`, the same rules as `zubra fmt`).
  - The lines it touched are then laid out by the compiler's own `formatRange`, but only if they were fmt-clean before.
  - The file must still parse afterwards, and gain no compile error (a value the compiler rejects for that prop), or nothing is written.
- **The Builder never edits these:** `<script>` and `<style>` bodies, comments, `{…}` expressions other than plain literals, and JSX components.
- **The Builder is a Zubra app.** Its page is two Zubra components made of Zubra UI (`src/app/views/builder-app.zb`, `builder-inspector.zb`), run by a plain controller (`src/app/main.js`) that holds the files, the preview and the selection.
- **The preview is the project's real output.** It is compiled in the page by `@zubra/compiler`'s WebAssembly build and run with `@zubra/runtime`. It runs in an `<iframe sandbox="allow-scripts" srcdoc>` at an opaque origin and reaches the Builder only by `postMessage`.

## Tests

```sh
npm test                 # Node: scanner, edits, the corpus round-trip, spikes
npx playwright test      # browser: open, select, edit, undo, reload
```

**The corpus round-trip** (`test/corpus.test.js`) reads the sibling checkouts `../zubra`, `../zubra-ui` and `../kit`, or `ZUBRA_DIR`, `ZUBRA_UI_DIR` and `KIT_DIR`. A missing checkout is skipped and reported.

**The shell-parity check:** `node scripts/parity.mjs`, with `npm run dev` running. On Windows, build the WebView2 host first: `dotnet build spikes/shell-parity/webview2 -c Release -o .shells/webview2`.
