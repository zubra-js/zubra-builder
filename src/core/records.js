// Records (plan/decisions/0007-records.md): what an app keeps, a list per kind (messages, orders),
// each in a JSON file. A records module is plain JavaScript the person can read and change: it
// reads and adds to `<DATA_DIR>/<name>.json` (DATA_DIR, else the app's `data` folder). Only server
// code imports it: a form's 'use server' function adds to it, a page's load reads it. When the
// Builder's helper runs the app, DATA_DIR is a copy of the data folder, thrown away afterwards.
// Pure: these functions return texts; the Builder writes them.

/** Where a kind of records' module goes, by its name: `/records/messages.js`. */
export const recordsKey = (name) => `/records/${name}.js`;

/** What is wrong with a name for records, in words, or null. */
export function recordsNameProblem(name) {
  if (!/^[a-z][a-zA-Z0-9]*$/.test(String(name ?? ''))) return 'Records are named like a variable, in the plural: messages, orders, bookings.';
  return null;
}

/**
 * The text of a records module for `name` (`messages`), whose records have `fields` (their names,
 * in order, as the form that adds them has them).
 */
export function recordsModule({ name, fields }) {
  return `// ${name}: what the app keeps, one record per entry, in ${name}.json.
// The file is in DATA_DIR if it is set (when the Builder runs the app, a copy of the data folder,
// thrown away afterwards), else in the app's data folder. Only server code imports this: a form's
// 'use server' function, or a page's load. Change it as you like: a database instead, say.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** What each record holds, besides its id and when it was added. */
export const fields = ${JSON.stringify(fields)};

const folder = process.env.DATA_DIR ?? 'data';
const file = join(folder, '${name}.json');

/** Every record, oldest first. */
export async function all() {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const list = JSON.parse(text.replace(/^\\uFEFF/, ''));
  if (!Array.isArray(list)) throw new Error(\`\${file} should hold a list of records: [ … ]\`);
  return list;
}

/** Put \`next\` in place of the file: on Windows, a moment later if a reader has it open. */
async function replace(next) {
  for (let tries = 0; ; tries++) {
    try {
      return await rename(next, file);
    } catch (error) {
      if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10 * (tries + 1)));
    }
  }
}

// One write at a time: two adds at once both keep their record. (In one server: two servers on
// one data folder would each keep only their own.)
let writing = Promise.resolve();

/** Keep a new record: its fields, an id, and when. Returns it. */
export function add(values) {
  const done = writing.then(async () => {
    const record = {};
    for (const field of fields) record[field] = values[field] ?? null;
    // Its own id and time, whatever the fields are called.
    record.id = crypto.randomUUID();
    record.added = new Date().toISOString();
    const list = await all();
    list.push(record);
    await save(list);
    return record;
  });
  writing = done.catch(() => {});
  return done;
}

/** Remove the record with this id. Returns whether there was one. */
export function remove(id) {
  const done = writing.then(async () => {
    const list = await all();
    const kept = list.filter((record) => record.id !== id);
    if (kept.length === list.length) return false;
    await save(kept);
    return true;
  });
  writing = done.catch(() => {});
  return done;
}

/** Written beside, then put in place: a crash never leaves half a file. */
async function save(list) {
  await mkdir(folder, { recursive: true });
  const next = \`\${file}.\${process.pid}.next\`;
  await writeFile(next, JSON.stringify(list, null, 2));
  await replace(next);
}
`;
}

/** Whether a records module has `remove` (made before it was written in, it has not). */
export const removesRecords = (text) => /export\s+(?:async\s+)?function\s+remove\s*\(/.test(String(text ?? ''));

/** The fields a records module says its records hold (`export const fields = [...]`), or null. */
export function fieldsOfModule(text) {
  const match = /export\s+const\s+fields\s*=\s*(\[[^\]]*\])/.exec(String(text ?? ''));
  if (!match) return null;
  try {
    const fields = JSON.parse(match[1].replace(/'/g, '"'));
    return Array.isArray(fields) && fields.every((f) => typeof f === 'string' && /^[a-z][a-zA-Z0-9]*$/.test(f)) ? fields : null;
  } catch {
    return null;
  }
}
