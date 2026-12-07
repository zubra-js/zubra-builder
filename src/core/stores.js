// Where a workspace's files live. A store lists component files by key (a POSIX path from the
// store's root, with a leading `/`), reads them, and writes them only if they still hold what the
// Builder last read: a file changed by another editor is never overwritten.
//
// interface Store {
//   name: string; writable: boolean;
//   keys(): Promise<string[]>;
//   read(key): Promise<string>;
//   write(key, text, expected): Promise<void>;   // throws a Conflict if the file isn't `expected`
// }
//
// `write` also creates and removes: `expected` null means the file must not exist yet (it is
// created, with its folders); `text` null removes the file (only if it is still `expected`).

/** Component files: `.zb`, and JSX components (`.zb.tsx`, `.zb.jsx`), which the Builder previews but never edits. */
export const COMPONENT_FILE = /\.zb(?:\.[jt]sx)?$/;

export class Conflict extends Error {
  constructor(key) {
    super(`${key} changed outside the Builder since it was read; it was not overwritten`);
    this.key = key;
  }
}

export class ReadOnly extends Error {}

/** A store in memory: `files` is `{ key: text }`. */
export function memoryStore(files, { name = 'memory', writable = true } = {}) {
  const held = new Map(Object.entries(files));
  return {
    name,
    writable,
    async keys() { return [...held.keys()].filter((key) => COMPONENT_FILE.test(key)).sort(); },
    async read(key) {
      // As the folder store fails (the File System Access API's NotFoundError): callers tell a file
      // gone by the error's name, whichever store they read.
      if (!held.has(key)) throw Object.assign(new Error(`no file ${key}`), { name: 'NotFoundError' });
      return held.get(key);
    },
    async write(key, text, expected) {
      if (!writable) throw new ReadOnly(`${name} is read-only`);
      if ((held.get(key) ?? null) !== expected) throw new Conflict(key);
      if (text === null) held.delete(key);
      else held.set(key, text);
    },
    /** The text as stored (for tests and for Save as…). */
    peek: (key) => held.get(key),
  };
}

const SKIP = new Set(['node_modules', 'dist', 'target']);
const decoder = () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * A store over a folder the user picked (`showDirectoryPicker()`), or any
 * FileSystemDirectoryHandle (the tests use the origin's private file system). Reads keep a
 * byte-order mark; a file that isn't UTF-8 can't be read rather than being re-encoded.
 */
export function directoryStore(root) {
  const handles = new Map();
  const handleFor = async (key) => {
    if (!handles.has(key)) {
      const parts = key.split('/').filter(Boolean);
      let dir = root;
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      handles.set(key, await dir.getFileHandle(parts.at(-1)));
    }
    return handles.get(key);
  };
  const readText = async (handle) => decoder().decode(await (await handle.getFile()).arrayBuffer());
  return {
    name: root.name,
    writable: true,
    async keys() {
      const keys = [];
      const walk = async (dir, prefix) => {
        for await (const [name, handle] of dir.entries()) {
          if (handle.kind === 'directory') {
            if (!name.startsWith('.') && !SKIP.has(name)) await walk(handle, `${prefix}${name}/`);
          } else if (COMPONENT_FILE.test(name)) {
            handles.set(`${prefix}${name}`, handle);
            keys.push(`${prefix}${name}`);
          }
        }
      };
      await walk(root, '/');
      return keys.sort();
    },
    async read(key) {
      return readText(await handleFor(key));
    },
    async write(key, text, expected) {
      const parts = key.split('/').filter(Boolean);
      if (expected === null) {
        // Create: the file must not exist yet (folders are made as needed).
        let dir = root;
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
        const exists = await dir.getFileHandle(parts.at(-1)).then(() => true, () => false);
        if (exists) throw new Conflict(key);
        const handle = await dir.getFileHandle(parts.at(-1), { create: true });
        handles.set(key, handle);
        const writable = await handle.createWritable();
        await writable.write(new TextEncoder().encode(text));
        await writable.close();
        return;
      }
      const handle = await handleFor(key);
      if ((await readText(handle)) !== expected) throw new Conflict(key);
      if (text === null) {
        // Remove: only the file the Builder created and nobody changed since.
        let dir = root;
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
        await dir.removeEntry(parts.at(-1));
        handles.delete(key);
        return;
      }
      const writable = await handle.createWritable();
      await writable.write(new TextEncoder().encode(text));
      await writable.close();
    },
  };
}
