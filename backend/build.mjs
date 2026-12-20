// Bundles each Lambda handler with esbuild into dist/<handler>/index.mjs.
// packages/geo and the road JSON files are bundled in, so each zip is self-contained.
import { build } from 'esbuild';
import { readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const handlersDir = 'src/handlers';
const entries = readdirSync(handlersDir).filter((f) => f.endsWith('.ts'));

if (entries.length === 0) {
  console.log('No handlers yet, nothing to build.');
  process.exit(0);
}

await Promise.all(
  entries.map((file) =>
    build({
      entryPoints: [join(handlersDir, file)],
      outfile: join('dist', basename(file, '.ts'), 'index.mjs'),
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'esm',
      minify: true,
      sourcemap: false,
      // AWS SDK v3 is provided by the nodejs22.x runtime.
      external: ['@aws-sdk/*'],
      // Road geometry is shared with the web app.
      alias: { '#roads': resolve('../web/public/roads') },
      banner: {
        js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
      logLevel: 'info',
    }),
  ),
);
