// The preview session's port (src/preview/session.js) without a DOM, for the Node tests: hosts
// are plain objects, and each frame can be made to load and to say things, as a real one would.

/** A FramePort whose frames the test drives. `hosts` records what each host shows. */
export function fakeFrames() {
  const frames = [];
  const port = {
    frames,
    /** The latest frame mounted. */
    get last() { return frames.at(-1); },
    mount(host, { srcdoc, title, onLoad, onMessage }) {
      let attached = true;
      const frame = {
        host, srcdoc, title, posted: [], ready: false, attached: () => attached,
        channel: /"channel":"([^"]+)"/.exec(srcdoc)?.[1] ?? null,
        /** The frame loads (once for its page; again means it navigated away). */
        load: () => onLoad(),
        /** The frame says something (as bridge.js would, or as hostile code might). */
        say: (data) => { if (attached) onMessage(data); },
        post: (message) => { frame.posted.push(message); },
        mark: (ready) => { frame.ready = ready; },
        detach: () => { attached = false; },
      };
      host.shows = { frame };
      frames.push(frame);
      return frame;
    },
    note(host, heading, text) { host.shows = { note: { heading, text } }; },
    clear(host) { host.shows = null; },
  };
  return port;
}
