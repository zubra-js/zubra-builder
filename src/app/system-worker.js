// System mode's reading, off the page's thread: describing a large app is a few hundred compiler
// calls (about a second), which would freeze the Builder. The worker has its own compiler. It is
// given a folder handle (or, for Zubra UI by name, the texts) and answers with the map.
import { directoryReader, mapSystem, memoryReader } from '../core/system/index.js';
import { loadCompiler } from './compiler.js';

// One compiler for every request: requests that arrive together share its loading. A load that
// fails (the dev server busy, a download cut short) is tried once more, and else forgotten, so the
// next request loads it again rather than failing for good.
let compiler = null;
const compilerOnce = () => {
  compiler ??= loadCompiler().catch(() => loadCompiler()).catch((error) => {
    compiler = null;
    throw error;
  });
  return compiler;
};

self.addEventListener('message', async (event) => {
  const { id, handle, files } = event.data ?? {};
  try {
    const loaded = await compilerOnce();
    const reader = handle ? directoryReader(handle) : memoryReader(files ?? {});
    const started = performance.now();
    const map = await mapSystem({ reader, compiler: loaded });
    map.took = Math.round(performance.now() - started);
    self.postMessage({ id, map });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
});
