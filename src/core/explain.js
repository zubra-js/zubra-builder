// What each part of a `.zb` file does, for someone who knows JavaScript but not Zubra: the
// Workbench's Explain panel. One function, explain. Pure: it reads the text with the Builder's
// scanner and takes what the compiler said about the file (`interface`); nothing is run.
//
// Each note has the line it is about, so the panel can take the editor there.
import { lineColumn, scan } from './scanner.js';
import { zbImports } from './imports.js';

/** What the runtime's functions do, when a script imports them from `@zubra/runtime`. */
const RUNTIME = {
  emit: 'emit(name, detail) sends an event out of the component, for whoever uses it to listen to (onname={…} on the tag).',
  onMount: 'onMount(fn) runs fn once the element is in the page (the place for timers, observers and DOM work).',
  onUnmount: 'onUnmount(fn) runs fn when the element leaves the page (clear what onMount started).',
  effect: 'effect(fn) runs fn now and again whenever the state it reads changes.',
  id: 'id() makes an id unique to this element, for label/for and aria attributes.',
  hasSlot: 'hasSlot(name) says whether the user of the component filled that slot.',
};

/**
 * Notes on `text` (a component's source). `facts.interface` is the compiler's `interface` output
 * (parsed), or null if it couldn't describe the file. Returns
 * `[{ id, kind, title, text, line, start, end }]` in file order: `kind` is one of component, prop,
 * slot, event, page, layout, load, action, state, function, import, runtime, directive, expression,
 * handler, style.
 */
export function explain(text, facts = {}) {
  const info = facts.interface ?? null;
  const doc = scan(text);
  const notes = [];
  const at = (start, end = start) => ({ line: lineColumn(text, start).line, start, end });
  const add = (kind, title, body, start, end, id = `${kind}:${start}:${title}`) => notes.push({ id, kind, title, text: body, ...at(start, end) });

  // The component itself: the root element.
  const host = doc.host;
  if (host) {
    add('component', `<${host.name}> is the component`, `This file defines the custom element <${host.name}> (a Web Component). The root tag holds its props, as attributes with their starting values; everything inside it is the template, the HTML each instance renders.${info?.shadow ? ' Its template lives in a shadow root, so outside CSS doesn\'t reach it.' : ''}`, host.start, host.tag.end);
    for (const prop of info?.props ?? []) {
      const attr = host.tag.attrs.find((a) => !a.spread && text.slice(a.name.start, a.name.end).replace(/:model$/, '').toLowerCase() === String(prop.attribute ?? prop.name).toLowerCase());
      const start = attr ? attr.start : host.tag.start;
      const starts = prop.required ? 'It has no default: whoever uses the component must set it.' : `It starts as ${JSON.stringify(prop.default)}.`;
      const twoWay = prop.model ? ' It is two-way: the component can change it and the user sees the new value.' : '';
      add('prop', `Prop ${prop.name}`, `A prop (an input, like a function parameter): ${prop.name}, of type ${prop.type}. ${starts}${twoWay} Use it in the template as {${prop.name}}; set it from outside as <${host.name} ${prop.attribute ?? prop.name}="…">.`, start, attr?.end ?? start);
    }
  } else {
    add('component', 'No root element', 'A Zubra component is one root element named like a custom element (with a dash, e.g. <order-card>), with the template inside it. This file has none yet.', 0, 0);
  }

  // The scripts: directives, load, state, functions, imports.
  for (const element of doc.elements) {
    if (element.name.toLowerCase() !== 'script' || !element.close) continue;
    const bodyStart = element.tag.end;
    const body = text.slice(bodyStart, element.close.start);
    const directive = /(['"])use (route|layout)(?:\s+([^'"\s]+))?(\s+root)?\1/.exec(body);
    if (directive) {
      const start = bodyStart + directive.index;
      if (directive[2] === 'route') {
        const address = info?.route?.pattern ?? directive[3] ?? 'its place in routes/';
        add('page', `A page at ${address}`, `'use route ${directive[3] ?? ''}' makes this component a page: the router renders it when someone visits ${address}.${(info?.route?.params ?? []).length ? ` The :${info.route.params.join(', :')} part${info.route.params.length > 1 ? 's' : ''} of the address arrive${info.route.params.length > 1 ? '' : 's'} as params.` : ''} The page opens inside the frames (layouts) above its address.`, start, start + directive[0].length);
      } else {
        add('layout', `A frame around ${directive[3] ?? 'its folder'}`, `'use layout ${directive[3] ?? ''}${directive[4] ?? ''}' makes this a frame (a layout): it wraps every page under ${directive[3] ?? 'its folder'}, and the page goes where its <zb-slot> is.${directive[4] ? ' "root" means it starts over: pages under it aren\'t inside the frames above.' : ''}`, start, start + directive[0].length);
      }
    }
    const load = /export\s+(async\s+)?function\s+load\b/.exec(body);
    if (load) add('load', 'load(): data from the server', 'export function load({ context, params, url }) runs on the server each time the page is requested, before it renders. What it returns becomes the page\'s props, so the page arrives with its data. It never reaches the browser.', bodyStart + load.index, bodyStart + load.index + load[0].length);
    for (const match of body.matchAll(/^[ \t]*let\s+([A-Za-z_$][\w$]*)/gm)) {
      add('state', `State ${match[1]}`, `let ${match[1]} is state: a plain variable, but when your code assigns to it, the parts of the template that read it update. No setState, no signals to call.`, bodyStart + match.index + match[0].indexOf('let'), bodyStart + match.index + match[0].length);
    }
    for (const match of body.matchAll(/^[ \t]*(?:const|function)\s+([A-Za-z_$][\w$]*)\s*(?:=\s*(?:async\s*)?\(|=\s*(?:async\s+)?[A-Za-z_$][\w$]*\s*=>|\()/gm)) {
      if (match[1] === 'load') continue;
      add('function', `Function ${match[1]}`, `${match[1]} is a function of the component, for the template's event handlers and expressions to call.`, bodyStart + match.index, bodyStart + match.index + match[0].length);
    }
  }
  const servers = serverFunctions(text);
  for (const { name, params, start, end } of servers) {
    const data = /^[A-Za-z_$][\w$]*$/.test(params.split(',')[0].trim()) ? params.split(',')[0].trim() : '';
    add('action', `${name}(): runs on the server`, `export async function ${name}(${params}) { 'use server' … } runs on the server when a form posts to it: its code, and what only it imports, never reach the browser (there, ${name} is the address it is served at). ${data ? `${data} holds what was typed, by each field's name. ` : ''}What it returns comes back to the form, as event.detail.value in its onaction.`, start, end);
  }
  for (const imported of zbImports(text)) {
    if (/\.zb(?:\.[jt]sx)?$/.test(imported.spec)) {
      const tag = imported.spec.split('/').at(-1).replace(/\.zb(?:\.[jt]sx)?$/, '');
      add('import', `Uses ${imported.spec}`, `import '${imported.spec}' loads another component, so its element (probably <${tag}>) can be used in this template. Components are used as tags, not called as functions.`, imported.start, imported.end);
    } else if (imported.spec === '@zubra/runtime') {
      const statement = text.slice(Math.max(0, text.lastIndexOf('import', imported.start)), imported.end);
      for (const name of Object.keys(RUNTIME)) if (new RegExp(`\\b${name}\\b`).test(statement)) add('runtime', `${name}() from the runtime`, RUNTIME[name], imported.start, imported.end, `runtime:${name}`);
    }
  }

  // The template: directives, expressions, event handlers, slots.
  const seen = new Set();
  for (const element of doc.elements) {
    if (!host || element === host || !isUnder(element, host)) continue;
    const name = element.name.toLowerCase();
    const directive = DIRECTIVES[name];
    if (directive && !seen.has(name)) { seen.add(name); add('directive', `<${name}>`, directive, element.start, element.tag.end); }
    for (const attr of element.tag.attrs) {
      if (attr.spread) continue;
      const attrName = text.slice(attr.name.start, attr.name.end);
      const asAttribute = attrName.toLowerCase();
      if (DIRECTIVES[asAttribute] && !seen.has(asAttribute)) {
        seen.add(asAttribute);
        add('directive', `${attrName}={…}`, DIRECTIVES[asAttribute], attr.start, attr.end);
      } else if (name === 'form' && asAttribute === 'action' && servers.some((fn) => new RegExp(`^\\{\\s*${fn.name}\\s*\\}$`).test(text.slice(attr.value?.start ?? attr.end, attr.end))) && !seen.has('form-action')) {
        seen.add('form-action');
        add('action', `<form ${text.slice(attr.start, attr.end)}>`, 'A form whose action is a server function: it posts what was typed to it. With the actions script on the page (the server puts it there), it is sent in the background and the page stays: onaction={(event) => …} gets the answer. Without JavaScript, the browser posts and comes back to the page.', attr.start, attr.end);
      } else if (/^on[a-z]/i.test(attrName) && !seen.has(`on:${attrName}`)) {
        seen.add(`on:${attrName}`);
        add('handler', `${attrName}={…}`, `${attrName} is an event listener: ${attrName}={() => …} runs the function when the element fires "${attrName.slice(2)}" (addEventListener, written in place).`, attr.start, attr.end);
      } else if (/^class:/.test(attrName) && !seen.has('class:')) {
        seen.add('class:');
        add('directive', attrName, `class:name={condition} adds the class when the condition is true, and removes it when false.`, attr.start, attr.end);
      }
    }
  }
  const expression = /\{(?!\s*\/\/)/.exec(text.slice(host?.tag.end ?? 0));
  if (host && expression) add('expression', '{ } in the template', 'Curly braces hold a JavaScript expression: {title} shows a value, {items.length} computes one, and attr={value} passes a value of any type (not only text). They update when the state or props they read change.', host.tag.end + expression.index, host.tag.end + expression.index + 1);

  // The style.
  for (const element of doc.elements) {
    if (element.name.toLowerCase() !== 'style') continue;
    add('style', 'Scoped styles', 'The <style> applies only to this component: its selectors can\'t leak out to the rest of the page. :host means the element itself.', element.start, element.tag.end);
  }
  for (const slot of info?.slots ?? []) {
    const found = doc.elements.find((e) => e.name.toLowerCase() === 'zb-slot' && (slot === 'default' ? !/name=/.test(text.slice(e.tag.start, e.tag.end)) : new RegExp(`name=["']${slot}["']`).test(text.slice(e.tag.start, e.tag.end))));
    add('slot', slot === 'default' ? 'The default slot' : `Slot ${slot}`, `${slot === 'default' ? '<zb-slot>' : `<zb-slot name="${slot}">`} is where the content written inside <${host?.name ?? 'the-tag'}>…</${host?.name ?? 'the-tag'}> by its user goes${slot === 'default' ? '' : ` (children with slot="${slot}")`}.`, found?.start ?? 0, found?.tag.end ?? 0);
  }
  for (const event of info?.events ?? []) {
    add('event', `Event ${event}`, `The component sends a "${event}" event (with emit). Whoever uses it listens with on${event}={(event) => …} and reads event.detail.`, host?.start ?? 0, host?.tag.end ?? 0, `event:${event}`);
  }
  return notes.sort((a, b) => a.start - b.start);
}

/**
 * The component's server functions: each `export (async) function name(…) { 'use server' … }`, the
 * directive first in its body (comments may come before it). `[{ name, params, start, end }]`,
 * offsets in `text`, `end` past the directive.
 */
export function serverFunctions(text) {
  const found = [];
  for (const element of scan(text).elements) {
    if (element.name.toLowerCase() !== 'script' || !element.close) continue;
    const bodyStart = element.tag.end;
    const body = text.slice(bodyStart, element.close.start);
    // Comments blanked out (offsets kept): a function commented out isn't one.
    const code = body.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, ' '));
    for (const match of code.matchAll(/export\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
      // Its parameters, to the matching parenthesis (a default value may hold calls).
      let i = match.index + match[0].length;
      for (let depth = 1; i < body.length && depth > 0; i++) {
        if (body[i] === '(') depth++;
        else if (body[i] === ')') depth--;
      }
      const params = body.slice(match.index + match[0].length, i - 1).trim();
      const open = /^\s*\{/.exec(body.slice(i));
      if (!open) continue;
      const inside = body.slice(i + open[0].length);
      const first = inside.replace(/^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/, '');
      const directive = /^(['"])use server\1/.exec(first);
      if (!directive) continue;
      const end = i + open[0].length + (inside.length - first.length) + directive[0].length;
      found.push({ name: match[1], params, start: bodyStart + match.index, end: bodyStart + end });
    }
  }
  return found;
}

const DIRECTIVES = {
  'zb-if': '<zb-if> / zb-if={condition} shows its content only while the condition is true (zb-else-if and zb-else follow it).',
  'zb-else-if': 'zb-else-if={condition}: the next branch of a zb-if.',
  'zb-else': 'zb-else: shown when no zb-if branch before it matched.',
  'zb-each': '<zb-each items={list} as="item" key={item.id}> repeats its content once per item, like list.map(item => …), keyed so items keep their state when the list changes.',
  'zb-switch': '<zb-switch value={x}> with <zb-case is="…"> shows the one case matching x, like a switch statement.',
  'zb-slot': '<zb-slot> marks where the content its user writes inside the tag goes.',
  'zb-await': '<zb-await promise={p}> shows <zb-pending>, <zb-then> or <zb-catch> as the promise settles.',
};

const isUnder = (element, host) => {
  for (let e = element.parent; e; e = e.parent) if (e === host) return true;
  return false;
};
