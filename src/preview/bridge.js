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
      // The same tag shows once per instance (variants): box the one that was pressed.
      selected.sort((a, b) => Number(pressed.includes(b)) - Number(pressed.includes(a)));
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

  /** The focused element, through open shadow roots. */
  const deepActive = () => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  };

  let pressed = []; // the elements under the last press that selected, innermost first
  // `via`: 'pointer' or 'keyboard'. After a pointer pick the Builder takes the focus back (for
  // Ctrl+Z); after a keyboard pick the focus stays where the user is.
  const select = (event, via) => {
    const path = event.composedPath().filter((node) => node instanceof Element);
    if (!path.length) return;
    pressed = path;
    const chain = path.map((node) => node.getAttribute('data-zb-at')).filter((at) => at && /^\d+:\d+$/.test(at)).slice(0, 64);
    send({ zb: 'select', chain, devtools: inspect(path[0]), tag: path[0].localName, via });
  };
  // A press selects when it is released: a disabled button gets no `click`, but does get
  // `pointerup`. The click that follows is the component's no more: while picking, it is kept
  // from the page (a link isn't followed, a button isn't pressed).
  // Only a press that began here: a drag that starts in the Builder (selecting text) and ends over
  // the preview is no pick.
  // A press that moved (a drag) picks only if it ends on what it began on: what was pressed is
  // what is selected.
  const down = new Map(); // pointerId → { x, y, target }
  // A press on a scrollbar is scrolling, not picking: the press lands on the scrolled element,
  // outside its client area.
  const onScrollbar = (event) => {
    const target = event.composedPath()[0];
    if (!(target instanceof Element)) return false;
    if (target === document.documentElement || target === document.body && document.scrollingElement === document.body) {
      const root = document.scrollingElement ?? document.documentElement;
      return event.clientX >= root.clientWidth || event.clientY >= root.clientHeight;
    }
    // Only an element that scrolls has a scrollbar (an inline <span> has no client box at all).
    const scrolls = target.clientWidth > 0 && (target.scrollHeight > target.clientHeight || target.scrollWidth > target.clientWidth);
    return scrolls && (event.offsetX >= target.clientLeft + target.clientWidth || event.offsetY >= target.clientTop + target.clientHeight);
  };
  // While picking, a press is the Builder's only: kept from the page from the start (a range
  // doesn't move, a panel doesn't resize, a colour area doesn't pick), not just its click. A press
  // on a scrollbar still scrolls.
  const keep = (event) => {
    if (!picking) return;
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener('pointerdown', (event) => {
    if (onScrollbar(event)) return;
    if (event.isPrimary && event.button === 0) down.set(event.pointerId, { x: event.clientX, y: event.clientY, target: event.composedPath()[0] });
    keep(event);
  }, true);
  for (const type of ['mousedown', 'mouseup', 'touchstart', 'touchend', 'dragstart', 'dblclick', 'contextmenu', 'auxclick']) document.addEventListener(type, (event) => { if (picking && !(type === 'mousedown' && onScrollbar(event))) keep(event); }, { capture: true, passive: false });
  document.addEventListener('pointermove', (event) => { if (down.has(event.pointerId)) keep(event); }, true);
  document.addEventListener('pointercancel', (event) => down.delete(event.pointerId), true);
  document.addEventListener('pointerup', (event) => {
    const began = down.get(event.pointerId);
    down.delete(event.pointerId);
    if (!began) return;
    keep(event);
    if (!picking || !event.isPrimary || event.button !== 0) return;
    const still = Math.hypot(event.clientX - began.x, event.clientY - began.y) <= 6;
    if (still || event.composedPath()[0] === began.target) select(event, 'pointer');
  }, true);
  document.addEventListener('click', (event) => {
    if (!picking) return;
    event.preventDefault();
    event.stopPropagation();
    // A click with no pointer (Enter or Space on a focused button) selects too, but only one on
    // the focused element: Enter in a form's field clicks its submit button for it, and that
    // button wasn't what the user was on.
    if (event.detail === 0 && !event.pointerType && event.composedPath()[0] === deepActive()) select(event, 'keyboard');
  }, true);

  document.addEventListener('DOMContentLoaded', async () => {
    const devtools = hook();
    if (devtools && !devtools.ready) devtools.connect?.();
    const element = document.querySelector('[data-zb-instance]');
    if (element) {
      const defined = await Promise.race([customElements.whenDefined(setup.tag).then(() => true), new Promise((resolve) => setTimeout(resolve, 8000, false))]);
      if (!defined) send({ zb: 'error', message: `<${setup.tag}> was never defined: one of the preview's modules didn't run` });
      Object.assign(element, setup.props);
      // The frames around a page: what the router gives them (`route`: the page being shown).
      for (const [index, frame] of (setup.frames ?? []).entries()) {
        const host = document.querySelector(`[data-zb-frame="${index}"]`);
        if (host) Object.assign(host, frame.props);
      }
      // Each variant: the same instance, with one prop set to one of its values.
      for (const variant of document.querySelectorAll('[data-zb-variant]')) {
        const index = Number(variant.getAttribute('data-zb-variant'));
        const { name, value } = setup.variants[index] ?? {};
        // Its own `name`, as its attribute has (build.js): radios don't join across instances.
        const own = typeof setup.props.name === 'string' ? { name: `${setup.props.name}-v${index}` } : {};
        if (name) Object.assign(variant, setup.props, own, { [name]: value });
      }
      // While picking, the click handler above takes the click first, so these run only when
      // the preview is being used.
      // Each instance's own opener (a variant of an overlay is closed like the main one).
      for (const opener of document.querySelectorAll('[data-zb-open]')) {
        const index = opener.getAttribute('data-zb-open');
        const target = index === '' ? element : document.querySelector(`[data-zb-variant="${Number(index)}"]`);
        if (target) opener.addEventListener('click', () => { target.open = true; });
      }
      if (setup.trigger) document.querySelector('[data-zb-trigger]')?.addEventListener('click', () => document.dispatchEvent(new CustomEvent(setup.trigger.event, { detail: setup.trigger.detail })));
    }
    for (let tries = 0; tries < 100 && devtools && !devtools.ready; tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    send({ zb: 'ready', devtools: Boolean(hook()?.ready) });
  });
}
