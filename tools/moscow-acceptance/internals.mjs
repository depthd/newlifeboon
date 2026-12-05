// Expose the game's exact pedestrian graph and collision shapes for batch queries.
// Scoping the extra exports to these two test imports leaves the shipped API unchanged.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
const base = new URL('../../src/city/moscow/', import.meta.url);
const transit = new URL('transit.ts?acceptance', base);
const world = new URL('native-world.ts?acceptance', base);
const extra = new Map([
  [transit.href, 'walkingLinks, walkKey, walkNetwork'],
  [world.href, 'publicSpaces, staticCollisions'],
]);
const hooks = registerHooks({
  load(url, context, next) {
    // The audited collision function runs without the Vite browser worker.
    if (url === new URL('layout-worker.ts?worker&inline', base).href)
      return { format: 'module', source: 'export default null', shortCircuit: true };
    const names = extra.get(url);
    if (!names) return next(url, context);
    const source = readFileSync(new URL(url), 'utf8') + '\nexport {' + names + '};\n';
    return { format: 'module-typescript', source, shortCircuit: true };
  },
});
let graph, native;
try {
  graph = await import(transit.href);
  native = await import(world.href);
} finally {
  hooks.deregister();
}
export const { walkingLinks, walkKey, walkNetwork } = graph;
export const { publicSpaces, staticCollisions } = native;
