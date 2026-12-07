// B2's acceptance: every Zubra UI component opens in the Builder, and a scripted test edits each of
// its props through the code path the UI uses, then passes the round-trip and compile checks. That
// path is the controller's: the control's input, as the inspector sends it, goes through
// propCommit / resetCommit (src/app/commit.js, which main.js's onPropEdit and onPropReset call),
// then Workspace.edit, with the controller's verify step (commit.js verifier). Only the DOM around
// it (the event, the guard for a field left by pressing Undo) isn't run.
//
// For each component, in a workspace over all of Zubra UI's files (as the Builder opens it):
// - it opens: its preview compiles (compilePreview, the same as the UI), and it has a manifest;
// - for each prop the inspector can edit on the host tag, set a different value, then check:
//   only the host tag's lines changed; the file still compiles; the manifest's default for that
//   prop is now the value set, and no other prop's default moved; the edited lines are
//   fmt-clean if they were before; the preview still compiles; and undo gives back the exact
//   bytes and the same compiled module;
// - props the inspector won't edit are counted, with the reason.
// A second test does the same for props written on child component tags (signin-block's
// <toggle-switch>, and so on): set, check, reset, undo.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { propCommit, resetCommit, verifier } from '../src/app/commit.js';
import { bindingOf, literalText, propsOf } from '../src/core/props.js';
import { assertLossless, pathOf, scan } from '../src/core/scanner.js';
import { memoryStore } from '../src/core/stores.js';
import { parseLiteral, sameValue } from '../src/core/values.js';
import { Workspace } from '../src/core/workspace.js';
import { zbImports } from '../src/core/imports.js';
import { compilePreview, resolveKey } from '../src/preview/build.js';
import { loadCompiler, root } from './helpers.js';

const compiler = loadCompiler();
const dir = join(root, 'node_modules', 'zubra-ui', 'components');
const sources = Object.fromEntries(readdirSync(dir).filter((name) => name.endsWith('.zb')).sort().map((name) => [`/components/${name}`, readFileSync(join(dir, name), 'utf8')]));
const { components } = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));

/**
 * The file and every `.zb` it imports, from the workspace's current texts. Imports are read as the
 * controller reads them (src/core/imports.js zbImports: the <script> blocks, not comments or strings).
 */
function closure(texts, key) {
  const files = {};
  const visit = (k) => {
    if (k in files || !(k in texts)) return;
    files[k] = texts[k];
    for (const { spec } of zbImports(texts[k])) if (/^\.{1,2}\//.test(spec) && /\.zb$/.test(spec)) visit(resolveKey(k, spec));
  };
  visit(key);
  return files;
}

/** A different value, of the kind the inspector would send for this prop. */
function another(prop, current) {
  switch (prop.control) {
    case 'choice': return prop.choices.find((choice) => choice !== current) ?? null;
    case 'boolean': return !current;
    case 'number': return (typeof current === 'number' ? current : 0) + 1;
    case 'text': return `${current ?? ''}edited`;
    default:
      if (Array.isArray(current)) return [...current, 'edited'];
      if (current && typeof current === 'object') return { ...current, edited: true };
      return typeof current === 'number' ? current + 1 : 'edited';
  }
}

/**
 * The edit the controller makes when the inspector commits `value` for `prop` on `target`: the
 * value goes in as the control sends it (src/app/inspector.js and builder-inspector.zb: a choice's
 * string, a switch's boolean, a field's text), through the controller's own propCommit
 * (src/app/commit.js), which reads it with valueFromInput and aims it at the tag by its path.
 * `{ value, label, make }`, or `{ error }` if the Builder would refuse it.
 */
function commitFor(target, prop, value) {
  const input = prop.control === 'boolean' || prop.control === 'choice' ? value
    : prop.control === 'literal' ? literalText(value)
    : String(value);
  const commit = propCommit(target, prop.name, input);
  if (!commit.error && !sameValue(commit.value, value)) return { error: `sent ${JSON.stringify(input)}, read back ${JSON.stringify(commit.value)}` };
  return commit;
}

/**
 * A workspace as the controller makes one (main.js): with its verify step, which refuses an edit
 * that adds a compile error, given the file and what it imports from the workspace's texts.
 */
function acceptanceWorkspace(store) {
  const workspace = new Workspace({ compiler, store });
  const texts = () => Object.fromEntries(Object.keys(sources).map((k) => [k, workspace.files.get(k) ?? sources[k]]));
  workspace.verify = verifier(compiler, async (key) => closure(texts(), key));
  return workspace;
}

const defaults = (declaration) => Object.fromEntries(propsOf(declaration).map((prop) => [prop.name, prop.default]));
const linesOutside = (text, start, end) => {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const nl = text.indexOf('\n', end);
  return [text.slice(0, from), nl < 0 ? '' : text.slice(nl)];
};
const results = { components: [], children: [] };

test(`B2: every Zubra UI component opens, and each of its props is edited (${components.length} components)`, async () => {
  const store = memoryStore(sources, { name: 'Zubra UI' });
  const workspace = acceptanceWorkspace(store);
  const tally = { components: 0, opened: 0, props: 0, edited: 0, readOnly: 0, readOnlyBy: {}, formatted: 0 };
  const failures = [];
  for (const component of components) {
    tally.components++;
    const key = `/components/${component.files[0]}`;
    const fail = (what) => failures.push(`${component.name}: ${what}`);
    const original = await workspace.read(key);
    const texts = () => Object.fromEntries([...Object.keys(sources)].map((k) => [k, workspace.files.get(k) ?? sources[k]]));
    const opened = compilePreview(compiler, closure(texts(), key), key);
    if (!opened.ok) { fail(`doesn't open: ${JSON.stringify(opened.diagnostics)}`); continue; }
    const declaration = compiler.manifest(key, closure(texts(), key)).declaration;
    if (!declaration) { fail('no manifest'); continue; }
    tally.opened++;
    const compiledBefore = compiler.compileJs(key, closure(texts(), key)).output;
    const entry = { name: component.name, props: 0, edited: 0, readOnly: [] };
    for (const prop of propsOf(declaration)) {
      tally.props++;
      entry.props++;
      const doc = scan(await workspace.read(key));
      const binding = bindingOf(doc, doc.host, prop, { host: true });
      if (!binding.editable) {
        tally.readOnly++;
        tally.readOnlyBy[binding.reason] = (tally.readOnlyBy[binding.reason] ?? 0) + 1;
        entry.readOnly.push(`${prop.name}: ${binding.reason}`);
        continue;
      }
      // What the inspector shows for the host, as the controller records it (main.js showSelection).
      const target = { key, path: pathOf(doc, doc.host), tag: doc.host.name, props: propsOf(declaration), host: true };
      const commit = commitFor(target, prop, another(prop, binding.current.value));
      if (commit.error) { fail(`${prop.name}: the inspector's input was refused: ${commit.error}`); continue; }
      const value = commit.value;
      const before = await workspace.read(key);
      const wasClean = compiler.formatRange(key, before, doc.host.tag.start, doc.host.tag.end) === null;
      let result;
      try {
        result = await workspace.edit(key, commit.make, commit.label);
      } catch (error) {
        fail(`${prop.name} = ${JSON.stringify(value)}: ${error.message}`);
        continue;
      }
      if (!result.changed) { fail(`${prop.name} = ${JSON.stringify(value)}: no change`); continue; }
      const after = result.after;
      // Only the host tag's lines changed.
      const [head, tail] = linesOutside(before, doc.host.tag.start, doc.host.tag.end);
      if (!after.startsWith(head) || !after.endsWith(tail)) fail(`${prop.name}: changed lines outside the host tag`);
      try { assertLossless(after, scan(after).tokens); } catch (error) { fail(`${prop.name}: ${error.message}`); }
      // It compiles, and the manifest says what the inspector set.
      const files = closure(texts(), key);
      const compiled = compiler.compileJs(key, files);
      if (!compiled.ok) fail(`${prop.name}: doesn't compile: ${compiled.diagnostics?.[0]?.message}`);
      const newDefaults = defaults(compiler.manifest(key, files).declaration);
      const written = parseLiteral(newDefaults[prop.name] ?? '');
      if (!written.ok || !sameValue(written.value, value)) fail(`${prop.name}: manifest default is ${newDefaults[prop.name]}, set ${JSON.stringify(value)}`);
      for (const [name, text] of Object.entries(defaults(declaration))) if (name !== prop.name && newDefaults[name] !== text) fail(`${prop.name}: also moved ${name} from ${text} to ${newDefaults[name]}`);
      // Laid out if it was clean, and stable under fmt.
      const host = scan(after).host;
      if (wasClean && compiler.formatRange(key, after, host.tag.start, host.tag.end) !== null) fail(`${prop.name}: edited lines aren't fmt-clean`);
      if (result.formatted) tally.formatted++;
      if (!compilePreview(compiler, files, key).ok) fail(`${prop.name}: preview doesn't compile`);
      // Undo: the exact bytes, and the same module.
      await workspace.undo();
      if ((await workspace.read(key)) !== before) fail(`${prop.name}: undo didn't restore the file`);
      tally.edited++;
      entry.edited++;
    }
    if ((await workspace.read(key)) !== original) fail('the file changed');
    if (store.peek(key) !== original) fail('the stored file changed');
    if (compiler.compileJs(key, closure(texts(), key)).output !== compiledBefore) fail('compiled output changed');
    results.components.push(entry);
  }
  write();
  console.log(JSON.stringify(tally));
  assert.deepEqual(failures, []);
  assert.equal(tally.opened, components.length);
});

test('B2: props written on child component tags are set, reset and undone', async () => {
  const store = memoryStore(sources, { name: 'Zubra UI' });
  const workspace = acceptanceWorkspace(store);
  const tags = new Map();
  for (const key of Object.keys(sources)) {
    const declaration = compiler.manifest(key, closure(sources, key)).declaration;
    if (declaration?.tagName) tags.set(declaration.tagName, propsOf(declaration));
  }
  const tally = { files: 0, childTags: 0, edits: 0, resets: 0, readOnly: 0 };
  const failures = [];
  for (const key of Object.keys(sources)) {
    const original = sources[key];
    const doc = scan(original);
    const children = doc.elements.filter((element) => element !== doc.host && tags.has(element.name.toLowerCase()));
    if (!children.length) continue;
    tally.files++;
    for (let i = 0; i < children.length; i++) {
      tally.childTags++;
      const id = children[i].id;
      for (const prop of tags.get(children[i].name.toLowerCase())) {
        const current = scan(await workspace.read(key));
        const element = current.elements[id];
        const binding = bindingOf(current, element, prop, { host: false });
        if (!binding.editable) { tally.readOnly++; continue; }
        const target = { key, path: pathOf(current, element), tag: element.name, props: tags.get(element.name.toLowerCase()), host: false };
        const commit = commitFor(target, prop, another(prop, binding.current.kind === 'absent' ? undefined : binding.current.value));
        if (commit.error) { failures.push(`${key} <${element.name}> ${prop.name}: the inspector's input was refused: ${commit.error}`); continue; }
        const value = commit.value;
        const before = await workspace.read(key);
        try {
          await workspace.edit(key, commit.make, commit.label);
        } catch (error) {
          failures.push(`${key} <${element.name}> ${prop.name}: ${error.message}`);
          continue;
        }
        const compiled = compiler.compileJs(key, closure(Object.fromEntries(Object.keys(sources).map((k) => [k, workspace.files.get(k) ?? sources[k]])), key));
        if (!compiled.ok) failures.push(`${key} <${element.name}> ${prop.name}: doesn't compile: ${compiled.diagnostics?.[0]?.message}`);
        // The tag now holds exactly the value set, read back the way the inspector reads it.
        const written = bindingOf(scan(await workspace.read(key)), scan(await workspace.read(key)).elements[id], prop, { host: false });
        if (!(written.current.kind === 'text' || written.current.kind === 'literal') || !sameValue(written.current.value, value)) failures.push(`${key} <${element.name}> ${prop.name}: wrote ${JSON.stringify(written.current)}, set ${JSON.stringify(value)}`);
        tally.edits++;
        // Reset removes the attribute when it was added; then undo both.
        const added = binding.current.kind === 'absent';
        if (added) {
          const resetting = resetCommit(target, prop.name);
          const reset = await workspace.edit(key, resetting.make, resetting.label);
          if (reset.after !== before) failures.push(`${key} <${element.name}> ${prop.name}: reset didn't restore the file`);
          tally.resets++;
          await workspace.undo();
        }
        await workspace.undo();
        if ((await workspace.read(key)) !== before) failures.push(`${key} <${element.name}> ${prop.name}: undo didn't restore the file`);
      }
    }
    if ((await workspace.read(key)) !== original) failures.push(`${key}: the file changed`);
  }
  results.children.push(tally);
  write();
  console.log(JSON.stringify(tally));
  assert.deepEqual(failures, []);
  assert.ok(tally.edits > 0);
});

function write() {
  mkdirSync(join(root, 'test-results'), { recursive: true });
  writeFileSync(join(root, 'test-results', 'components.json'), `${JSON.stringify(results, null, 2)}\n`);
}
