import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '#roads': fileURLToPath(new URL('../web/public/roads', import.meta.url)) } },
  test: { testTimeout: 20_000, hookTimeout: 30_000 },
});
