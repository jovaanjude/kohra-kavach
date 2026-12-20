import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:5198',
    viewport: { width: 1600, height: 900 },
    // Software WebGL so the smoke tests run the same on any machine or CI runner.
    launchOptions: { args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: [
    {
      command: 'pnpm exec vite --port 5198 --strictPort',
      // Tests never touch a deployed backend.
      env: { VITE_WS_URL: 'ws://127.0.0.1:8787/prod' },
      url: 'http://localhost:5198',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter backend dev',
      port: 8787,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
