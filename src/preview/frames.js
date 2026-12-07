// The preview session's port to the DOM (session.js): frames in the browser. The one place the
// frame's sandbox is set and a message's source is checked.
//
// - `sandbox="allow-scripts"`, and nothing else, hard-coded: the project's code runs at an opaque
//   origin and reaches the Builder by postMessage alone (plan/decisions/0001, decision 5).
// - One window `message` listener routes each message by its source window to that frame's
//   handler: a message from any other window, or after a frame was detached, goes nowhere.

/** The FramePort over `win`'s document. */
export function iframeFrames(win = window) {
  const routes = new Map(); // a frame's window → its onMessage
  win.addEventListener('message', (event) => {
    const route = routes.get(event.source);
    if (route) route(event.data);
  });
  const doc = win.document;
  return {
    /** A fresh frame in `host`, replacing what was there. */
    mount(host, { srcdoc, title, onLoad, onMessage }) {
      const frame = doc.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('title', title);
      frame.id = 'preview';
      frame.addEventListener('load', onLoad);
      frame.srcdoc = srcdoc;
      host.replaceChildren(frame);
      const window = frame.contentWindow;
      routes.set(window, onMessage);
      return {
        post: (message) => frame.contentWindow?.postMessage(message, '*'),
        mark: (ready) => (ready ? frame.setAttribute('data-ready', '') : frame.removeAttribute('data-ready')),
        detach: () => routes.delete(window),
      };
    },
    /** A note in `host` (no preview: why), replacing what was there. */
    note(host, heading, text) {
      const note = doc.createElement('empty-state');
      note.heading = heading;
      note.textContent = text;
      host.replaceChildren(note);
    },
    clear(host) {
      host.replaceChildren();
    },
  };
}
