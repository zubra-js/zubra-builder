# Requests for `zubra` and `zubra-ui`

The Builder doesn't change `zubra` or `zubra-ui` itself. Each item here says what is needed, the evidence, and how the Builder works around it until the change lands. Paths are at zubra `a12b622b` and zubra-ui `8ee30e2` unless noted.

## zubra

### Z1. Expose the formatter's piece list through the request API

**Needed:** a request command, for example `{"command": "pieces", "path", "files"}`, that answers with `format::pieces(source)`: every piece of the file with its kind and byte range. That function already exists and covers every byte of the file in order (`src/format.rs:262-331`). `refactor` uses it (`src/refactor.rs:197`). It is `pub(crate)`.

**Why:**
- The compiler's AST has only start positions and drops comments (`src/diagnostic.rs:6-9`, `src/parser.rs:716-725`), so it can't drive an editor.
- `fmt`, `refactor` and the Builder all need the same lossless view. Today the Builder repeats `fmt`'s scanning rules in JavaScript (`src/core/scanner.js`).

**Workaround here:** the private scanner, checked by the corpus round-trip (`test/corpus.test.js`).

### Z2. Source positions for static markup under `--devtools`

**Needed:** with `devtools: true`, a source position for every template element, not only for parts. For example, each static element in the `template` string could get a start offset, or a table could map a template node path to its offset.

**Why:** today static markup produces no part, so it has no position (`src/emit_js.rs:1159-1170`). Clicking a plain `<p>`, or a child component written with only static attributes, gives `inspect()` nothing better than the host tag's line. B1b measured it (`plan/evidence/b1-spikes.md`): DevTools positions fall on the open tag of 1,183 of the 2,442 template elements in zubra, zubra-ui and the kit (48%).

**Workaround here:** the preview compiles an instrumented copy of each file. Every template element gets a `data-zb-at` attribute holding its offset in the original file, inserted by the Builder's scanner. The file on disk is never changed. The cost is a second compile of each preview file, and an attribute in the preview DOM that the real output doesn't have.

### Z3. A `formatRange` wrapper in `@zubra/compiler/wasm`

**Needed:** `createCompiler(...).formatRange(source, start, end, options)`, next to `format` (`compiler/core.js:129-133`).

**Why:** `formatRange` answers JSON inside JSON (`src/request.rs:244-257`) in UTF-8 byte offsets, and every caller has to repeat the decoding.

**Workaround here:** `src/core/compiler.js` calls `request({command: 'formatRange', ...})` and converts the offsets.

### Z4. The unknown-command message is out of date

`src/request.rs:586-589` says "expected compile, check, format or convert". The API also takes `formatRange`, `refactor`, `load`, `join`, `minify`, `virtual`, `typescript`, `cli` and `help`.

### Z5. Accept a file that starts with a byte-order mark

**Needed:** the parser skips a leading U+FEFF, as editors and Node do.

**Why:** a `.zb` saved "UTF-8 with BOM" (Windows editors offer it) doesn't compile. `@zubra/compiler` 6.0.6 on `<BOM><x-a label="hi">…</x-a>` answers `1:1 ZB1002 expected the component's host element`. The user sees a file that looks right and a message about a missing host. (The second MVP check found it; `zubra check` rejects it the same way.)

**Workaround here:** the Builder keeps the mark (it never rewrites what it didn't mean to), and says why there's no preview: "It starts with a byte-order mark, which the compiler doesn't accept" (`e2e/mvp-check-2.spec.js`). The location it shows doesn't count the mark as a column.

### Z6. `join` keeps a bare import of a package module it merged

**Needed:** when `join` merges a module whose path is a package specifier (`zubra-ui/components/action-button.js`), it drops the importer's `import "zubra-ui/components/action-button.js"`, as it does for a relative one.

**Why:** joining `x-page.js` (which imports `zubra-ui/components/action-button.zb`) with that component answers `ok`, yet the output still has `import "zubra-ui/components/action-button.js";`. In a browser that import fails ("Failed to resolve module specifier"); with a bundler it would load the component a second time.

**Workaround here:** `previewModules` (`src/preview/build.js`) removes a bare import that names a module in the join.

## zubra-ui

### U1. Run `zubra fmt` once, and check it in CI

74 of the 100 components aren't fmt-clean (`zubra fmt --check`; the list is in `plan/evidence/b0-confirmed.md`). CI doesn't check formatting (`.github/workflows/ci.yml` runs `npm ci`, `npm test` and `test-element.mjs`). The kit has the same gap: 5 of 14 files, no CI.

**Effect on the Builder:** it formats an edited line only if the line was already fmt-clean (decision 0001), so in these files its edits stay unformatted.

### U2. Declare the free-typed props

`text-field`'s `type`, `cluster-layout`'s `justify` and `align`, and other closed sets are typed `string`, because nothing declares their values. The inspector can only offer a text box for them. Adding a `declare const` union or an `@prop {…}` doc would make them choices. The roadmap's Risks section already notes this.

### U3. No member descriptions

No component uses `@prop {Type} name - text`, so manifest members have no description, and the inspector shows no help text under a prop.
