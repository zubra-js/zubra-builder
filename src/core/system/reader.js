// What System mode reads a project through: `{ list(), read(key) }`. Keys are folder-relative
// paths starting with `/` (`/src/app.zb`). Pure: the browser's folder reader and the tests' readers
// both give this shape (plan/decisions/0003-system-mode.md).
//
// Never read secrets: a file whose name looks like one is refused by name, in `list()` and again in
// `read()`, before anything opens it. The Builder needs no values from them, only that they exist.

/** Folders never listed: installed packages, builds, caches, version control. */
export const SKIP_FOLDERS = new Set(['node_modules', 'dist', 'build', 'target', 'coverage', 'test-results', 'playwright-report', '.git', '.cache']);

/** Files over this size aren't read (2 MB): no source file the map needs is that big. */
export const MAX_BYTES = 2 * 1024 * 1024;

/** Whether `key` names a file that may hold a secret or private data. */
export function isSecret(key) {
  const name = key.split('/').at(-1).toLowerCase();
  const parts = key.toLowerCase().split('/');
  return name === '.env' || name.startsWith('.env.')
    || /\.(pem|key|p12|pfx|crt|cer|der|jks|keystore)$/.test(name)
    || /^id_(rsa|dsa|ecdsa|ed25519)/.test(name)
    || /\.(db|sqlite|sqlite3)$/.test(name) || /\.(db|sqlite|sqlite3)-(wal|shm|journal)$/.test(name)
    // A `secrets` folder: whatever it keeps, except source code (an app's own feature may be named
    // so, and its screens and code are no secret).
    || ((parts.includes('secrets') || parts.includes('.secrets')) && !SOURCE_CODE.test(name));
}

const SOURCE_CODE = /\.(zb|zb\.tsx|zb\.jsx|ts|tsx|js|mjs|cjs|jsx|md|css)$/;

/** Whether a folder is skipped: the list above, and dot-folders other than `.github`. */
export const skipFolder = (name) => SKIP_FOLDERS.has(name) || (name.startsWith('.') && name !== '.github');

/** A reader over texts in memory (`{ key: text }`), for tests and the Zubra UI library. */
export function memoryReader(files) {
  return {
    async list() {
      return Object.keys(files).filter((key) => !isSecret(key)).sort().map((key) => ({ key, size: files[key].length }));
    },
    async read(key) {
      if (isSecret(key)) throw new Error(`${key} isn't read: it may hold a secret`);
      if (!(key in files)) throw Object.assign(new Error(`${key} not found`), { name: 'NotFoundError' });
      return files[key];
    },
  };
}

/** A reader over a FileSystemDirectoryHandle (the browser: a folder the person opened). */
export function directoryReader(root) {
  const decoder = () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const handles = new Map();
  return {
    async list() {
      const out = [];
      const walk = async (dir, prefix) => {
        for await (const [name, handle] of dir.entries()) {
          const key = `${prefix}${name}`;
          if (handle.kind === 'directory') {
            if (!skipFolder(name)) await walk(handle, `${key}/`);
          } else if (!isSecret(key)) {
            handles.set(key, handle);
            const file = await handle.getFile();
            out.push({ key, size: file.size, lastModified: file.lastModified });
          }
        }
      };
      await walk(root, '/');
      return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    },
    async read(key) {
      if (isSecret(key)) throw new Error(`${key} isn't read: it may hold a secret`);
      let handle = handles.get(key);
      if (!handle) {
        let dir = root;
        const parts = key.split('/').filter(Boolean);
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
        handle = await dir.getFileHandle(parts.at(-1));
      }
      const file = await handle.getFile();
      if (file.size > MAX_BYTES) throw new Error(`${key} is over 2 MB`);
      return decoder().decode(await file.arrayBuffer());
    },
  };
}
