// The compiler, as the Builder uses it: `@zubra/compiler`'s WebAssembly build, the same module in
// the browser and in Node's tests. Everything here is a request to it; nothing reads files.
//
// The request API speaks UTF-8 byte offsets (zubra src/request.rs `formatRange`); the Builder
// speaks JavaScript string indices. The conversions are here and nowhere else.
import { createCompiler } from '@zubra/compiler/wasm';

/**
 * A Builder compiler over `zubra.wasm`: a `WebAssembly.Module`, or an instance when the module
 * can't be instantiated synchronously (a browser's main thread).
 */
export function compilerFrom(wasm) {
  const zubra = createCompiler(wasm);
  const request = (body) => zubra.request(body);

  return {
    request,

    /** Whether `source` parses as a component: `{ ok, diagnostics }`. */
    parses(path, source) {
      const response = request({ command: 'format', path, files: { [path]: source } });
      return { ok: response.ok, diagnostics: response.diagnostics ?? [] };
    },

    /** The whole file laid out by `zubra fmt`, or null when it doesn't parse. */
    format(path, source) {
      const response = request({ command: 'format', path, files: { [path]: source } });
      return response.ok ? response.output : null;
    },

    /**
     * What `zubra fmt` would write over the lines that `[start, end)` touches, as one edit in
     * string indices: `{ start, end, text }`, or null when those lines are already formatted.
     * Throws when the file doesn't parse.
     */
    formatRange(path, source, start, end) {
      const response = request({ command: 'formatRange', path, files: { [path]: source }, start: byteOffset(source, start), end: byteOffset(source, end) });
      if (!response.ok) throw new CompileFailure(response);
      const { edit } = JSON.parse(response.output);
      if (!edit) return null;
      const from = indexOfByte(source, edit.start);
      const to = indexOfByte(source, edit.end);
      // The compiler answers with the text that would be there, even when it is the same.
      if (source.slice(from, to) === edit.text) return null;
      return { start: from, end: to, text: edit.text };
    },

    /** One component's element module: `{ ok, output, diagnostics }`. */
    compileJs(path, files, options = {}) {
      return request({ path, files, emit: 'js', ...options });
    },

    /** One component's Custom Elements Manifest declaration, or null with diagnostics. */
    manifest(path, files) {
      const response = request({ path, files, emit: 'manifest' });
      if (!response.ok) return { declaration: null, diagnostics: response.diagnostics ?? [] };
      const manifest = JSON.parse(response.output);
      return { declaration: manifest.modules?.[0]?.declarations?.[0] ?? null, diagnostics: [] };
    },

    /** Merge element modules into one, in dependency order (zubra src/joined.rs). */
    join(at, modules) {
      return request({ command: 'join', at, modules });
    },
  };
}

export class CompileFailure extends Error {
  constructor(response) {
    super(response.diagnostics?.[0]?.message ?? response.error ?? 'the compiler refused the file');
    this.diagnostics = response.diagnostics ?? [];
  }
}


/** The UTF-8 byte offset of a string index. */
export function byteOffset(text, index) {
  let bytes = 0;
  for (let i = 0; i < index; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < index) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}

/** The string index of a UTF-8 byte offset (floored to the start of a character). */
export function indexOfByte(text, bytes) {
  let at = 0;
  let i = 0;
  while (i < text.length) {
    const c = text.codePointAt(i);
    const size = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    if (at + size > bytes) break;
    at += size;
    i += c > 0xffff ? 2 : 1;
  }
  return i;
}

