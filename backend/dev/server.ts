/**
 * The whole backend on this computer: `pnpm --filter backend dev`.
 * The same handlers as on AWS, with an emulated DynamoDB and WebSocket API.
 */
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Bundled first because the handlers import road files through the #roads alias.
const outfile = resolve('dist/dev/server.mjs');
await build({
  entryPoints: ['dev/main.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  alias: { '#roads': resolve('../web/public/roads'), '@kk/geo': resolve('../packages/geo/src/index.ts') },
});
await import(pathToFileURL(outfile).href);
