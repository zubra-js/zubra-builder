// The preview session: the Builder's side of the preview, behind two methods (`show`, `tell`) and
// two callbacks (`onPick`, `onNote`). Its other side is bridge.js, inside the frame.
//
// `show` makes a host right for an entry: it syncs the files from disk, follows imports through
// `sources` (drafts included), compiles, and puts the project's real output in a fresh sandboxed
// frame. Or, on failure, a note. Every staleness and safety rule lives here, so callers need no
// guards:
// - the latest `show` wins: an older, slower one changes nothing;
// - no stale frame is left up after a failure;
// - a frame that navigated away (a second load) is never heard again;
// - only the current frame is heard, on its own channel, and every field of what it says is
//   checked. It can report a pick, that it is ready, or an error, and nothing else: no message can
//   change a file or ask for an undo (plan/decisions/0001, decision 5).
// - Picks and highlights map through the text the frame was built from (a draft, say), which is
//   the text its marks point into.
//
// The DOM sits behind a port, `frames` (frames.js in the browser; a fake in the Node tests).
import { propsOf } from '../core/props.js';
import { elementAtPath, pathOf, scan } from '../core/scanner.js';
import { instanceFor } from '../app/instance.js';
import { variantsOf } from '../app/usage.js';
import { compilePreview, previewDocument, previewModules } from './build.js';

const BOM = String.fromCharCode(0xfeff);

/**
 * @param {object} deps
 * @param {object} deps.compiler   the loaded compiler (src/core/compiler.js)
 * @param {object} deps.frames     the FramePort: `{ mount(host, { srcdoc, title, onLoad, onMessage }) → Frame,
 *   note(host, heading, text), clear(host) }`; a Frame is `{ post(message), mark(ready), detach() }`
 * @param {object} deps.assets     `{ origin, runtime, styles, imports }` for previewDocument (absolute URLs)
 * @param {object} [deps.demos]    Zubra UI's demo content, by tag (site/demos.js)
 * @param {(key, files) => object|null} deps.manifestOf   a component's manifest declaration, or null
 * @param {() => Promise<void>} [deps.relist]   list the folder again (a file was deleted or renamed)
 * @param {(pick) => void} deps.onPick   `{ path, via, devtools, frame }` for every well-formed pick from the
 *   current frame; `path` is the picked tag's path in the entry's text, or null when it names nothing;
 *   `frame`, the key of the frame (shell, layout) the pick was in, when it was in one, else null
 * @param {(note) => void} deps.onNote   `{ text, tone }` for the status line
 * @param {() => string} [deps.token]    a new channel token
 * @returns {{ show(request): Promise<object>, tell(wish): void }}
 */
export function createPreview({ compiler, frames, assets, demos = {}, manifestOf, relist, onPick, onNote, token = () => crypto.randomUUID() }) {
  let generation = 0;
  let requested = null; // the entry the latest show asked for
  let current = null; // { frame, host, entry, files, channel, ready, loads }
  let lastHost = null;
  const wish = { picking: true, selection: null };

  const drop = () => {
    current?.frame.detach();
    current = null;
  };
  /** Draw in `host`; the host used before, if another, is emptied (no frame keeps running unseen). */
  const into = (host) => {
    if (lastHost && lastHost !== host) frames.clear(lastHost);
    lastHost = host;
  };

  /** The entry's files, after syncing them with the disk; a file gone means one relist, then again. */
  async function gather(entry, workspace, sources, around = []) {
    const all = async () => {
      let files = await sources.closure(entry);
      for (const key of around) files = { ...(await sources.closure(key)), ...files };
      return files;
    };
    for (let attempt = 0; ; attempt++) {
      try {
        let gone = false;
        for (const key of Object.keys(await all())) {
          if (!key.startsWith('/')) continue; // a package's component: never the project's to sync
          const changed = await workspace.sync(key);
          if (changed === 'gone') gone = true;
          else if (changed) onNote({ text: `${key} changed outside the Builder; it's shown as it is now.`, tone: 'neutral' });
        }
        if (gone) throw Object.assign(new Error('a file was deleted or renamed outside the Builder'), { name: 'NotFoundError' });
        return await all();
      } catch (error) {
        if (error?.name === 'NotFoundError' && relist && attempt === 0) {
          await relist();
          continue;
        }
        throw error;
      }
    }
  }

  /**
   * Make `host` right for `entry` as it is now (drafts, disk changes, scripts read fresh). Never
   * rejects. Resolves to `{ kind }`:
   * - `shown` (`files`: the text it was built from; `problems: ''`);
   * - `failed`: it doesn't compile; a note is drawn and no frame is current (`files`, `problems`);
   * - `error`: it couldn't be read or built; a note is drawn, and said (`message`);
   * - `empty`: `entry` was null; the `empty` note is drawn;
   * - `overtaken`: a later `show` started; this one changed nothing.
   * `within`, for a page: `[{ key, props }]`, outermost first, the frames the router draws it in (the
   * app's shell, its layouts), each given `props` (`route`). Not with `variants`.
   */
  async function show({ entry, workspace, sources, host, variants = false, within = [], empty = { heading: 'Nothing open', text: '' } }) {
    const number = ++generation;
    const overtaken = () => number !== generation;
    requested = entry;
    if (!entry) {
      drop();
      into(host);
      frames.note(host, empty.heading, empty.text);
      return { kind: 'empty' };
    }
    try {
      let around = variants ? [] : within.filter((frame) => frame?.key && frame.key !== entry);
      const build = async (keys) => {
        const files = await gather(entry, workspace, sources, keys);
        if (overtaken()) return null;
        const extras = await sources.scripts(files);
        for (const text of sources.takeNotes()) onNote({ text, tone: 'neutral' });
        if (overtaken()) return null;
        return { files, compiled: compilePreview(compiler, files, entry, extras) };
      };
      let built = await build(around.map((frame) => frame.key));
      if (!built) return { kind: 'overtaken' };
      // A frame whose file isn't there (deleted or renamed since the Map was read): the page without it.
      const missing = around.filter((frame) => typeof built.files[frame.key] !== 'string');
      if (missing.length) {
        onNote({ text: `${entry} is shown without ${missing.map((frame) => frame.key).join(' and ')}: it can't be read.`, tone: 'neutral' });
        around = around.filter((frame) => !missing.includes(frame));
      }
      // A frame that doesn't compile: the page alone, and said so (its own problems are its frame's).
      if (!built.compiled.ok && around.length) {
        const alone = await build([]);
        if (!alone) return { kind: 'overtaken' };
        if (alone.compiled.ok) {
          const broken = built.compiled.diagnostics.find((d) => d.file && d.file !== entry)?.file ?? around[0].key;
          onNote({ text: `${entry} is shown without its frame: ${broken} doesn't compile as it is.`, tone: 'neutral' });
          built = alone;
          around = [];
        }
      }
      const { files, compiled } = built;
      if (!compiled.ok) {
        drop();
        into(host);
        const bom = files[entry]?.startsWith(BOM) ? ' It starts with a byte-order mark, which the compiler doesn\'t accept: save it as UTF-8 without one.' : '';
        const props = manifestOf(entry, files) ? ' Its props can still be edited.' : ' Edit it in your editor; the Builder previews it once it compiles.';
        frames.note(host, 'No preview', `${entry} doesn't compile as it is; the problems are above.${bom}${props}`);
        return { kind: 'failed', files, problems: compiled.diagnostics.map((d) => `${d.file ?? ''}:${d.line}:${d.column} ${d.code} ${d.message}`).join('\n') };
      }
      const doc = scan(files[entry]);
      const channel = token();
      const framing = around.map((frame) => {
        const host = scan(files[frame.key]).host;
        return host ? { key: frame.key, index: compiled.keys.indexOf(frame.key), tag: host.name, at: `${compiled.keys.indexOf(frame.key)}:${host.start}`, props: frame.props ?? {} } : null;
      }).filter(Boolean);
      const srcdoc = previewDocument({
        modules: previewModules(compiler, compiled.modules),
        locals: compiled.locals,
        instance: { ...instanceFor(doc, demos[doc.host?.name]), variants: variants ? variantsOf(propsOf(manifestOf(entry, files))) : null, frames: framing },
        assets,
        channel,
      });
      drop();
      into(host);
      const session = { host, entry, files, channel, ready: false, loads: 0, frames: new Map(framing.map((frame) => [frame.index, frame.key])) };
      session.frame = frames.mount(host, { srcdoc, title: `Preview of ${entry}`, onLoad: () => loaded(session), onMessage: (data) => received(session, data) });
      current = session;
      return { kind: 'shown', files, problems: '', frames: framing.map((frame) => frame.key) };
    } catch (error) {
      if (overtaken()) return { kind: 'overtaken' };
      drop();
      into(host);
      const message = reason(error);
      frames.note(host, 'No preview', `The Builder couldn't build the preview of ${entry}: ${message}`);
      onNote({ text: `Couldn't preview ${entry}: ${message}`, tone: 'danger' });
      return { kind: 'error', message };
    }
  }

  /** What the Builder wants the frame to show: picking on or off, the selected tag's path. */
  function tell({ picking, selection } = {}) {
    if (picking !== undefined) {
      wish.picking = Boolean(picking);
      if (current?.ready) current.frame.post({ zb: 'mode', picking: wish.picking });
    }
    if (selection !== undefined) {
      wish.selection = selection;
      if (current?.ready) current.frame.post(highlightOf(current));
    }
  }

  /** A highlight message: the selected path, as a mark in the text the frame was built from. */
  function highlightOf(session) {
    const element = wish.selection ? elementAtPath(scan(session.files[session.entry]), wish.selection) : null;
    return { zb: 'highlight', at: element ? `0:${element.start}` : null };
  }

  /** A second load means the frame left the page the Builder wrote for it: never heard again. */
  function loaded(session) {
    session.loads++;
    if (session.loads > 1 && current === session) {
      session.frame.mark(false);
      drop();
      onNote({ text: 'The preview left the page the Builder made for it, so the Builder stopped listening to it. Edit or reopen the file to preview it again.', tone: 'danger' });
    }
  }

  function received(session, data) {
    if (session !== current) return;
    const message = parse(data, session.channel);
    if (!message) return;
    if (message.zb === 'ready') {
      session.ready = true;
      session.frame.mark(true);
      session.frame.post({ zb: 'mode', picking: wish.picking });
      session.frame.post(highlightOf(session));
    } else if (message.zb === 'error') {
      onNote({ text: `The preview reported an error: ${message.message}`, tone: 'danger' });
    } else if (message.zb === 'select') {
      const current = requested === session.entry;
      const frame = current ? frameOf(session, message.chain) : null;
      onPick({ path: current && !frame ? pickedPath(session, message.chain) : null, via: message.via, devtools: message.devtools, frame });
    }
  }

  return { show, tell };
}

/**
 * What the frame said, checked field by field, or null. `select`'s chain becomes `[[file, offset]]`
 * marks (at most 64, well-formed only); `devtools` is reduced to plain strings and a number.
 */
function parse(data, channel) {
  if (typeof data !== 'object' || data === null || data.channel !== channel) return null;
  if (data.zb === 'ready') return { zb: 'ready' };
  if (data.zb === 'error') return { zb: 'error', message: String(typeof data.message === 'string' ? data.message : 'an error').slice(0, 300) };
  if (data.zb !== 'select' || !Array.isArray(data.chain) || data.chain.length > 64) return null;
  const chain = data.chain.filter((at) => typeof at === 'string' && /^\d+:\d+$/.test(at)).map((at) => at.split(':').map(Number));
  const component = data.devtools && typeof data.devtools === 'object' && data.devtools.component && typeof data.devtools.component === 'object' ? data.devtools.component : null;
  const devtools = component ? { tag: typeof component.tag === 'string' ? component.tag : '', file: typeof component.file === 'string' ? component.file : '', line: Number(component.at?.line) || null } : null;
  return { zb: 'select', chain, via: data.via === 'keyboard' ? 'keyboard' : 'pointer', devtools };
}

/**
 * The picked tag's path: the innermost mark in the opened file (marks from other files are the
 * insides of the components it uses), found in the text the frame was built from; no such mark
 * (the stage around the component) is the component itself. Null if the mark names no tag there.
 */
function pickedPath(session, chain) {
  const doc = scan(session.files[session.entry]);
  const mark = chain.find(([file]) => file === 0);
  const element = mark ? doc.elements.find((e) => e.start === mark[1]) : doc.host;
  return element ? pathOf(doc, element) : null;
}


/**
 * The frame a pick was in, or null: the first mark, innermost first, that is the page's own or a
 * frame's decides (a mark in a component used inside either is passed over).
 */
function frameOf(session, chain) {
  for (const [file] of chain) {
    if (file === 0) return null;
    if (session.frames.has(file)) return session.frames.get(file);
  }
  return null;
}

/** Why something couldn't be read, in words. */
function reason(error) {
  if (error?.name === 'NotFoundError') return 'it was deleted or renamed outside the Builder.';
  if (error instanceof TypeError && /decode|encoding/i.test(error.message)) return 'it isn\'t UTF-8 text, and the Builder doesn\'t re-encode files.';
  return error?.message ?? String(error);
}
