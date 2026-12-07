// What the component mode offers besides editing: a component's variants, and how to use it in a
// project (the roadmap's component mode: "see every variant", "copy the usage snippet or
// `shadcn add` command"). Pure, so the Node tests check it.

/** Where Zubra UI's shadcn registry serves each component as `.zb` source (zubra-ui scripts/build.mjs, `r/src/`). */
export const REGISTRY = 'https://zubra-js.github.io/zubra-ui/r/src';

/**
 * The props that make variants: those with a fixed set of values (a union of strings), as
 * `[{ name, values }]`, in the manifest's order. The empty string is a value like any other.
 */
export const variantsOf = (props) => props
  .filter((prop) => prop.control === 'choice' && prop.choices?.length > 1)
  .map((prop) => ({ name: prop.name, values: prop.choices }));

/**
 * How to use the component in file `key`, whose host tag is `tag`:
 * - `snippet`: the import and the tag, for a component file in the same folder;
 * - `install`: for a Zubra UI component, the command that adds its `.zb` source to a project
 *   (`src/components/<name>.zb`); for a folder's own file, nothing (it is already in the project).
 */
export function usageOf({ key, tag, library }) {
  if (!key || !tag) return { snippet: '', install: '', from: '' };
  const file = key.split('/').at(-1);
  const name = file.replace(/\.zb$/, '');
  const path = library ? `./components/${file}` : `.${key}`;
  // The path as a JavaScript string: a folder named `it's` must not end it early.
  const quoted = `'${path.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return {
    snippet: `<script>\n  import ${quoted}\n</script>\n<${tag}></${tag}>\n`,
    install: library ? `npx shadcn add ${REGISTRY}/${name}.json` : '',
    from: library ? 'From a file in src/, once it is added:' : 'From a file at the top of this folder:',
  };
}
