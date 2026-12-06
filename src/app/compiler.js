// The compiler in the Builder's page: `@zubra/compiler`'s zubra.wasm, served by Vite.
import wasmUrl from '@zubra/compiler/zubra.wasm?url';
import { compilerFrom } from '../core/compiler.js';

export async function loadCompiler() {
  const module = await WebAssembly.compileStreaming(fetch(wasmUrl));
  try {
    // From the module, so a request that traps gets a fresh instance next time.
    return compilerFrom(module);
  } catch {
    // A browser that won't instantiate a module this size synchronously on the main thread.
    return compilerFrom(await WebAssembly.instantiate(module, {}));
  }
}
