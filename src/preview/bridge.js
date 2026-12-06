// The preview's side of the conversation with the Builder. This function is written into the
// preview document as text (`bridge.toString()`), so it must not refer to anything outside itself.
//
// It sends:   { zb: 'ready' | 'select' | 'error', channel, ... }
// It accepts: { zb: 'mode', picking } and { zb: 'highlight', at } from its parent only.
//
// A click while picking selects: the bridge reports the chain of `data-zb-at` marks from the
// clicked node up to the document (crossing shadow roots), innermost first, and what the
// runtime's DevTools hook says about the node (its component's file and line, and the bindings
// at the node). The Builder decides what the click means; the bridge only reports.
export function bridge({ channel, setup }) {
  const send = (message) => parent.postMessage({ ...message, channel }, '*');
  // Packages written for bundlers read `process.env.NODE_ENV` (Zag does); bundlers define it.
  globalThis.process ??= { env: { NODE_ENV: 'development' } };
  let picking = true;
  document.documentElement.toggleAttribute('data-zb-picking', picking);

  addEventListener('error', (event) => send({ zb: 'error', message: String(event.message ?? event.error ?? 'error') }));
  // A module that fails to load fires `error` on its script element, not on the window.
  document.addEventListener('error', (event) => {
    if (event.target instanceof HTMLScriptElement) send({ zb: 'error', message: 'a module of the preview failed to load' });
  }, true);
  addEventListener('unhandledrejection', (event) => send({ zb: 'error', message: String(event.reason?.message ?? event.reason) }));
  // DevTools' "open in editor" goes to the Builder, never to a dev-server endpoint.
  addEventListener('zubra:open', (event) => event.preventDefault());

  addEventListener('message', (event) => {
    if (event.source !== parent || typeof event.data !== 'object' || event.data === null) return;
    const { zb } = event.data;
    if (zb === 'mode') {
      picking = Boolean(event.data.picking);
      document.documentElement.toggleAttribute('data-zb-picking', picking);
    } else if (zb === 'highlight') {
      for (const marked of deepAll('[data-zb-selected]')) marked.removeAttribute('data-zb-selected');
      const at = typeof event.data.at === 'string' && /^\d+:\d+$/.test(event.data.at) ? event.data.at : null;
      selected = at ? deepAll(`[data-zb-at="${at}"]`) : [];
      for (const element of selected) element.setAttribute('data-zb-selected', '');
      place();
    }
  });

  /** `querySelectorAll` through open shadow roots too (a `shadow` component's template). */
  function deepAll(selector, root = document) {
    const found = [...root.querySelectorAll(selector)];
    for (const element of root.querySelectorAll('*')) if (element.shadowRoot) found.push(...deepAll(selector, element.shadowRoot));
    return found;
  }

  // The selection is drawn as a box over the page, not as a style on the element: it shows inside
  // shadow roots, and it never changes how the component itself is styled.
  let selected = [];
  let box = null;
  function place() {
    const target = selected.find((element) => element.isConnected);
    if (!target) { box?.remove(); box = null; return; }
    if (!box) {
      box = document.createElement('div');
      box.setAttribute('data-zb-box', '');
      box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #6366f1;border-radius:3px;box-sizing:border-box;';
      document.documentElement.append(box);
    }
    const rect = target.getBoundingClientRect();
    Object.assign(box.style, { left: `${rect.left - 3}px`, top: `${rect.top - 3}px`, width: `${rect.width + 6}px`, height: `${rect.height + 6}px` });
  }
  addEventListener('scroll', place, true);
  addEventListener('resize', place);
  new MutationObserver(() => requestAnimationFrame(place)).observe(document, { subtree: true, childList: true, attributes: true });

  const hook = () => globalThis.__ZUBRA_DEVTOOLS__;
  const position = (at) => (at && typeof at.line === 'number' ? { line: at.line, column: at.column } : null);
  function inspect(node) {
    const devtools = hook();
    if (!devtools?.ready) return null;
    try {
      const found = devtools.inspect(node);
      if (!found) return null;
      return {
        component: found.component ? { tag: found.component.tag, file: found.component.file, at: position(found.component.at) } : null,
        here: (found.bindings ?? []).filter((binding) => binding.here && binding.at).map((binding) => ({ operation: binding.operation, at: position(binding.at) })),
      };
    } catch {
      return null;
    }
  }

  // While picking, outline what a click would select: the innermost element written in the opened
  // file (marks `0:…`; other files' marks are the insides of the components it uses).
  let hovered = null;
  const hover = (target) => {
    if (target === hovered) return;
    hovered?.removeAttribute('data-zb-hover');
    hovered = target;
    hovered?.setAttribute('data-zb-hover', '');
  };
  document.addEventListener('pointerover', (event) => {
    hover(event.composedPath().find((node) => node instanceof Element && /^0:\d+$/.test(node.getAttribute('data-zb-at') ?? '')) ?? null);
  }, true);
  // The pointer left the preview: nothing is under it.
  document.addEventListener('pointerout', (event) => { if (!event.relatedTarget) hover(null); }, true);

  // Undo and redo belong to the Builder, also while the preview has the focus (after a click in
  // it); not while typing in one of the preview's own fields.
  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    const typing = event.composedPath().some((node) => node instanceof HTMLElement && (node.isContentEditable || /^(input|textarea|select)$/i.test(node.tagName)));
    const key = event.key.toLowerCase();
    const direction = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' ? 'redo' : null;
    if (!direction || typing) return;
    event.preventDefault();
    send({ zb: 'history', direction });
  }, true);

  document.addEventListener('click', (event) => {
    if (!picking) return;
    const path = event.composedPath().filter((node) => node instanceof Element);
    if (!path.length) return;
    event.preventDefault();
    event.stopPropagation();
    const chain = path.map((node) => node.getAttribute('data-zb-at')).filter((at) => at && /^\d+:\d+$/.test(at)).slice(0, 64);
    send({ zb: 'select', chain, devtools: inspect(path[0]), tag: path[0].localName });
  }, true);

  document.addEventListener('DOMContentLoaded', async () => {
    const devtools = hook();
    if (devtools && !devtools.ready) devtools.connect?.();
    const element = document.querySelector('[data-zb-instance]');
    if (element) {
      const defined = await Promise.race([customElements.whenDefined(setup.tag).then(() => true), new Promise((resolve) => setTimeout(resolve, 8000, false))]);
      if (!defined) send({ zb: 'error', message: `<${setup.tag}> was never defined: one of the preview's modules didn't run` });
      Object.assign(element, setup.props);
      // While picking, the click handler above takes the click first, so these run only when
      // the preview is being used.
      document.querySelector('[data-zb-open]')?.addEventListener('click', () => { element.open = true; });
      if (setup.trigger) document.querySelector('[data-zb-trigger]')?.addEventListener('click', () => document.dispatchEvent(new CustomEvent(setup.trigger.event, { detail: setup.trigger.detail })));
    }
    for (let tries = 0; tries < 100 && devtools && !devtools.ready; tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    send({ zb: 'ready', devtools: Boolean(hook()?.ready) });
  });
}
