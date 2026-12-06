// Each probe checks behaviour where it can, not only that a name exists.
customElements.define('x-parity', class extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML = '<span part="label">part</span>';
  }
});

const color = (element) => getComputedStyle(element).color;
const part = (id) => document.getElementById(id).shadowRoot.querySelector('[part]');
const attempt = (probe) => {
  try {
    return Boolean(probe());
  } catch {
    return false;
  }
};

const probes = {
  '@scope': () => 'CSSScopeRule' in window && color(document.querySelector('.scoped .target')) === 'rgb(1, 2, 3)',
  '::part()': () => color(part('plain-part')) === 'rgb(4, 5, 6)',
  '::part() inside @scope': () => color(part('scoped-part')) === 'rgb(7, 8, 9)',
  'CSS nesting': () => color(document.querySelector('.nesting .inner')) === 'rgb(10, 11, 12)',
  popover: () => {
    const element = document.getElementById('popover');
    element.showPopover();
    const open = element.matches(':popover-open');
    element.hidePopover();
    return open;
  },
  'declarative shadow DOM': () => {
    const host = document.getElementById('dsd-host');
    if (typeof host.setHTMLUnsafe !== 'function') return false;
    host.setHTMLUnsafe('<div id="dsd"><template shadowrootmode="open"><b>in shadow</b></template></div>');
    return Boolean(host.querySelector('#dsd').shadowRoot?.querySelector('b'));
  },
  'display: grid-lanes': () => CSS.supports('display', 'grid-lanes'),
  ':has()': () => CSS.supports('selector(:has(a))'),
  'oklch() and color-mix()': () => CSS.supports('color', 'oklch(0.5 0.1 100)') && CSS.supports('color', 'color-mix(in oklab, red, blue)'),
  'import maps': () => HTMLScriptElement.supports?.('importmap') === true,
  'constructed stylesheets': () => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('a { color: red; }');
    return 'adoptedStyleSheets' in Document.prototype && sheet.cssRules.length === 1;
  },
  'form-associated custom elements': () => 'attachInternals' in HTMLElement.prototype && 'formAssociated' in (class extends HTMLElement { static formAssociated = true; }),
  'WebAssembly.compileStreaming': () => typeof WebAssembly.compileStreaming === 'function',
  'File System Access (showDirectoryPicker)': () => typeof window.showDirectoryPicker === 'function',
  'origin private file system': () => typeof navigator.storage?.getDirectory === 'function',
};

const results = Object.fromEntries(Object.entries(probes).map(([name, probe]) => [name, attempt(probe)]));
window.parity = { userAgent: navigator.userAgent, results };
document.getElementById('out').textContent = JSON.stringify(window.parity, null, 2);
document.documentElement.dataset.done = '';
