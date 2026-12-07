// Keep private names out of this public repository (plan/decisions/0003-system-mode.md, decision 8).
//
// The Builder is checked against real apps on its owner's machine; their names must never reach a
// commit or a pull request. This reads an untracked list of private names, one per line
// (`.private-names`, git-ignored; `#` starts a comment), and looks for each, as a whole word,
// ignoring case, in:
// - the staged changes (`git diff --cached`): added lines only;
// - any files given as arguments (a pull request's body, before it is sent).
//
// A hit fails, listing where. With no list (as in CI), it does nothing and says so.
//
//   node scripts/privacy-check.mjs [pr-body.md ...]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const listFile = join(root, '.private-names');
if (!existsSync(listFile)) {
  console.log('privacy-check: no .private-names list here, so nothing to check.');
  process.exit(0);
}
const names = readFileSync(listFile, 'utf8').split(/\r?\n/).map((line) => line.replace(/#.*/, '').trim()).filter(Boolean);
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = names.map((name) => ({ name, re: new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`, 'i') }));

const hits = [];
const look = (where, text) => {
  text.split(/\r?\n/).forEach((line, i) => {
    for (const { name, re } of patterns) if (re.test(line)) hits.push(`${where}:${i + 1}: "${name}" in: ${line.trim().slice(0, 160)}`);
  });
};

// Staged changes: only the lines being added.
const diff = execFileSync('git', ['diff', '--cached', '--unified=0', '--no-color'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
let file = '';
for (const line of diff.split(/\r?\n/)) {
  if (line.startsWith('+++ ')) file = line.slice(6);
  else if (line.startsWith('+') && !line.startsWith('+++')) look(`staged ${file}`, line.slice(1));
}
for (const path of process.argv.slice(2)) look(path, readFileSync(path, 'utf8'));

if (hits.length) {
  console.error(`privacy-check: ${hits.length} private name${hits.length === 1 ? '' : 's'} found:\n${hits.join('\n')}`);
  process.exit(1);
}
console.log(`privacy-check: none of ${names.length} private names found.`);
