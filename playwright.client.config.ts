import { defineConfig, devices } from '@playwright/test';

// Low-memory review can reuse explicitly started local servers without a Next build.
// This does not replace the normal production-backed browser check below.
const runningClient = process.env.GAMBO_E2E_RUNNING_CLIENT_URL;
if (runningClient) {
  const url = new URL(runningClient);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/' || url.username || url.password || url.search || url.hash) {
    throw new Error('Running-server review accepts only a local development origin.');
  }
}
export default defineConfig({
  testDir: './tests/e2e-client', outputDir: 'test-results-client',
  fullyParallel: true, workers: 1, retries: 0, timeout: 120_000, reporter: 'list',
  use: { baseURL: runningClient ?? 'http://localhost:8087', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'expo-desktop-web', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } } },
    { name: 'expo-mobile-web', use: { ...devices['Pixel 7'] } },
  ],
  webServer: runningClient ? undefined : [
    {
      command: 'npm run build && next start --hostname 127.0.0.1 --port 3012',
      url: 'http://127.0.0.1:3012', timeout: 180_000, reuseExistingServer: false, stdout: 'pipe', stderr: 'pipe',
      env: { NEXT_TELEMETRY_DISABLED: '1', GAMBO_TRADING_ENABLED: 'false' },
    },
    {
      command: 'npm exec --workspace=@gambo/client -- expo start --web --clear --host localhost --port 8087 --max-workers 1',
      url: 'http://localhost:8087/status', timeout: 180_000, reuseExistingServer: false, stdout: 'pipe', stderr: 'pipe',
      env: { CI: '1', BROWSER: 'none', EXPO_NO_TELEMETRY: '1', EXPO_NO_DOTENV: '1', EXPO_PUBLIC_EXECUTION_ENV: 'live', EXPO_PUBLIC_API_URL: 'http://127.0.0.1:3012', EXPO_PUBLIC_SANDBOX_EXECUTION_MODE: 'false', EXPO_PUBLIC_PRIVY_APP_ID: '', EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID: '' },
    },
  ],
});
