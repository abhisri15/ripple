// `npm test`: bundle test/ripple.test.js with esbuild, swapping Atlassian/LLM/SQL modules for fakes, then run it.
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, '..', 'src');
const fakes = path.join(here, 'fakes');

// Real module (relative to src/) -> fake that replaces it.
const FAKES = {
  'lib/atlassian/jira': 'jira.js',
  'lib/atlassian/twg': 'twg.js',
  'lib/atlassian/jsm': 'jsm.js',
  'lib/llm': 'llm.js',
  'impact/llm-judge': 'llm.js',
  'indexing/tickets': 'tickets.js',
  'storage/db': 'db.js',
  'storage/schema': 'schema.js',
  'seed/seeder': 'seeder.js',
};
// Packages swapped for fakes.
const PACKAGE_FAKES = { '@forge/events': 'events.js' };

const swap = {
  name: 'swap-in-fakes',
  setup(b) {
    b.onResolve({ filter: /^@forge\/events$/ }, (args) => ({ path: path.join(fakes, PACKAGE_FAKES[args.path]) }));
    b.onResolve({ filter: /^\.\.?\// }, (args) => {
      const target = path.relative(src, path.resolve(args.resolveDir, args.path)).replace(/\\/g, '/').replace(/\.js$/, '');
      return FAKES[target] ? { path: path.join(fakes, FAKES[target]) } : undefined;
    });
  },
};

const outfile = path.join(here, '.out', 'ripple.test.mjs');
await build({
  entryPoints: [path.join(here, 'ripple.test.js')],
  bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'warning',
  external: ['@forge/*'],
  plugins: [swap],
});
await import(pathToFileURL(outfile).href);
