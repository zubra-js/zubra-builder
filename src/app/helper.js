// The Builder's side of the local helper (helper/main.js; ADR 0006): reading the link the helper
// printed, the open folder's fingerprint (which the helper checks against its own folder), and its
// four calls. Every call is a POST of JSON to 127.0.0.1, with the token the link carried.

/**
 * The pairing in a link the helper printed (`http://localhost:5173/#helper=<port>.<token>`), or in
 * just its fragment; null if there is none.
 */
export function pairingOf(text) {
  const match = /(?:^|#)helper=(\d{1,5})\.([A-Za-z0-9_-]{43})(?:$|[&\s])/.exec(String(text ?? '').trim());
  if (!match) return null;
  const port = Number(match[1]);
  return port > 0 && port < 65536 ? { port, token: match[2] } : null;
}

/**
 * The fingerprint of a folder, as helper/main.js `fingerprintOf` makes it: its package.json's text
 * (a byte-order mark kept) and the names at its top, not dot-names, not node_modules, sorted.
 */
export async function fingerprintOf(names, packageText) {
  const listed = names.filter((name) => !name.startsWith('.') && name !== 'node_modules').sort();
  const bytes = new TextEncoder().encode(`${packageText ?? ''}\n${listed.join('\n')}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The fingerprint of a folder the person opened (a FileSystemDirectoryHandle). */
export async function folderFingerprint(handle) {
  const names = [];
  for await (const name of handle.keys()) names.push(name);
  let text = null;
  try {
    const file = await (await handle.getFileHandle('package.json')).getFile();
    text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer());
  } catch { text = null; }
  return fingerprintOf(names, text);
}

/**
 * The helper at `port`, paired with `token`. Each call resolves to `{ status, body }`; a helper
 * that doesn't answer rejects (the Builder says to start it again).
 */
export function helperClient({ port, token }, { fetch: send = globalThis.fetch } = {}) {
  const call = async (path, input) => {
    const response = await send(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
      cache: 'no-store',
      credentials: 'omit',
    });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    return { status: response.status, body };
  };
  return {
    port,
    hello: (fingerprint) => call('/hello', { fingerprint }),
    run: (action, fingerprint, confirm = false) => call('/run', { action, fingerprint, confirm }),
    output: (run, since) => call('/output', { run, since }),
    stop: (run) => call('/stop', { run }),
  };
}
