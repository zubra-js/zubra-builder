# W3: records: evidence

*2026-12-07, branch `w3-records`, stacked on `s2-helper`. The decision record is [ADR 0007](../decisions/0007-records.md).*

## What it does

- **New…, a form, "Keep what is sent, as records named" `messages`:**
  - The form's server function adds each send, after its checks.
  - `records/messages.js` (plain JavaScript: `fields`, `all`, `add`, a JSON file) is made in the same change.
  - An app that didn't say where its data is gains `"zubra": { "data": "DATA_DIR" }` and `data` in `.gitignore`, in the same undo step.
- **New…, a page, "It shows records":** its `load` reads them, and it lists them newest first. With none, it says "No messages yet."
- **The test copy.** When the Builder runs the app (the helper, ADR 0006), the app gets a copy of `data/`, thrown away when it stops. Its real records are never written.

## The proof

**In a real browser, through the helper.** The test generated an app with a Messages page holding a contact form that keeps messages. The helper installed it from npm and ran `dev`. Then, in Chromium:

```text
empty: true                                 ("No messages yet.")
send twice → the page comes back each time
listed: [ 'Grace', 'Ada' ]                  (newest first)
says: "Thank you: it was sent." | at /messages
real data/: untouched                       (the run used a copy)
```

**For real** (`node server.js`, no helper): a send is kept in `data/messages.json`, and after a restart the page still lists it.

**Tests:**
- `test/records.test.js` (8):
  - a records module run for real: the fields, the `id` and when it was `added`;
  - ten adds at once, all kept;
  - adds while pages read, none lost (on Windows the rename waits);
  - a byte-order mark is read; a file that isn't a list says which file;
  - the form and the page compile, and the browser's modules have neither the import nor the calls (the server halves do);
  - names that would clash are refused; `id` and `added` belong to the record;
  - a form that keeps records posts as a plain form;
  - a new app declares its data, and git leaves it out.
- `test/helper.test.js` (+1):
  - the app ran on a copy that held the real records and its own new one;
  - the real file is unchanged, and the copy is gone after Stop;
  - a `.db` file, or a database package, still stops it.
- `e2e/start.spec.js` (+2):
  - the form and the records module made together; the page that shows them previews "No messages yet."; the undos;
  - an app made before records gains the declaration in the same change; a second form whose fields the records don't keep is refused; one Undo reverts all three files.

```text
npm test                         → 121 / 121
npx playwright test (×3)         → 240 / 240   (80 tests)
```

## The review round

Nine findings were confirmed, all fixed:
- **Records lost or dropped:**
  - On Windows, an add lost its record when a page was reading the file (157 of 300 in the reviewer's run). The rename now waits and tries again.
  - A second form keeping to existing records silently dropped the fields they don't keep. It is now refused, and the status says which fields.
- **Real data at risk:**
  - Records added to an app that didn't declare its data ran on the real `data/` under the helper. The declaration is now added with the first records.
  - A declared data folder hid a `.db` file or `node:sqlite` elsewhere. Those still stop the app.
- **The page and the form:**
  - After a send with JavaScript, the page's list didn't update. A form that keeps records now posts as a plain form, so the page comes back with it.
  - Fields named `id` or `added` overwrote the record's own.
  - A stale "It shows records" choice carried over to the next page.
- **The test copy:**
  - A copy that failed, or a start that failed, left the copy behind.
  - A link in `data/` would have pointed the copy back at real data. Links are now copied as files.
