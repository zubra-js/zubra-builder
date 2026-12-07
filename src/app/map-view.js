// What the Map shows, from a system map (src/core/system): plain words, ready for
// <builder-map>. One function, mapViewOf: the view's props for a map and a selected page. Pure,
// so the Node tests check it.

/** The lanes of "At a glance", top to bottom. Each says what it found, or what it looked for. */
function glanceOf(map) {
  const lanes = [];
  const pages = map.lenses.pages;
  lanes.push({
    id: 'people-see',
    label: 'People see',
    text: pages?.state === 'not-found' ? `No pages found. Looked for ${pages.lookedFor}.`
      : `${count(map.pages.length, 'page')} in ${count(map.layouts.length, 'frame')}${map.errorPage ? ', and a page for when something is missing' : ''}.`,
  });
  const blocks = map.components.filter((c) => c.inside && c.kind === 'block').length;
  lanes.push({ id: 'building-blocks', label: 'Building blocks', text: blocks ? `${count(blocks, 'building block')} the pages are made of.` : 'No building blocks outside the pages.' });
  for (const [id, label] of [['people-do', 'People do'], ['app-works', 'The app works'], ['app-keeps', 'The app keeps']]) {
    lanes.push({ id, label, text: 'The Builder doesn\'t read this part of an app yet.', later: true });
  }
  return lanes;
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The pages, grouped by the frame they open in (the innermost frame that starts over, or the app's
 * frame), each group in address order. `selected` is a page's key.
 */
function pageGroups(map, selected = null) {
  const frameOf = (page) => page.frames[0] ?? null; // outermost frame the page is drawn in
  const groups = new Map();
  for (const layout of map.layouts) groups.set(layout.key, { id: layout.key, title: layout.title, address: layout.pattern === '/' ? 'every address' : `${layout.pattern} and below`, own: layout.root, pages: [] });
  const none = { id: 'none', title: 'Pages without a frame', address: '', own: false, pages: [] };
  for (const page of [...map.pages].sort((a, b) => a.pattern.localeCompare(b.pattern))) {
    const group = groups.get(frameOf(page)) ?? none;
    group.pages.push({ key: page.key, address: page.address, title: page.title, who: page.who.text, feature: page.feature?.name ?? '', selected: page.key === selected });
  }
  return [...groups.values(), none].filter((group) => group.pages.length);
}

/** "About this", for a selected page: plain sentences, then where it lives. */
function aboutPage(map, key) {
  const page = map.pages.find((p) => p.key === key);
  if (!page) return null;
  const frameTitles = page.frames.map((frameKey) => map.layouts.find((l) => l.key === frameKey)?.title).filter(Boolean);
  const lines = [
    `People reach it at ${page.address}.`,
    frameTitles.length ? `It opens inside ${frameTitles.join(', then ')}.` : 'It opens on its own, without a frame.',
    `${page.who.text} can see it.`,
  ];
  if (page.feature) lines.push(`It's part of ${page.feature.name}.`);
  if (page.load) lines.push('It fetches what it shows when it opens.');
  if (page.basis === 'text') lines.push('The Builder read its address from its text: the file doesn\'t compile as it is.');
  return { key: page.key, title: page.title, lines, file: page.key, pattern: page.pattern };
}

/** Problems, in words, and what the Builder set aside. */
function notesOf(map) {
  return {
    problems: map.problems.map((problem) => ({ message: problem.message, files: problem.files.join(', ') })),
    unrecognised: map.unrecognised.map((item) => ({ key: item.key, what: item.what })),
  };
}

/** Nothing picked: the "About this" panel's empty state. */
const NO_PAGE = { key: '', title: '', lines: [], file: '' };

/**
 * Everything <builder-map> shows, for `map` (mapSystem's) with page `selected` (a file key, or
 * null): `{ heading, subtitle, lanes, groups, problems, unrecognised, about }`.
 */
export function mapViewOf(map, selected = null) {
  const notes = notesOf(map);
  return {
    heading: `${map.kindText}${map.name ? ` · ${map.name}` : ''}`,
    subtitle: `${map.files} files read in ${((map.took ?? 0) / 1000).toFixed(1)} s. Nothing in the app was run or changed.`,
    lanes: glanceOf(map),
    groups: pageGroups(map, selected),
    problems: notes.problems,
    unrecognised: notes.unrecognised,
    about: aboutPage(map, selected) ?? NO_PAGE,
  };
}