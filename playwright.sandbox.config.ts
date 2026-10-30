import { defineConfig, devices } from '@playwright/test';
const origin = process.env.GAMBO_E2E_RUNNING_CLIENT_URL ?? 'http://localhost:8081';
const url = new URL(origin);
if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  || url.pathname !== '/' || url.username || url.password || url.search || url.hash) throw new Error('Sandbox journeys require a local development origin.');
export default defineConfig({ testDir: './tests/e2e-sandbox', outputDir: 'test-results-sandbox', workers: 1, retries: 0,
  timeout: 90000, reporter: 'list', use: { baseURL: origin, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'sandbox-desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } } },
    { name: 'sandbox-mobile-web', use: { ...devices['Pixel 7'] } },
  ],
});
