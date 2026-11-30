const { defineConfig, devices } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const os = require('os');

const dbFile = path.join(os.tmpdir(), 'devops-practica-playwright.sqlite');
for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(`${dbFile}${suffix}`, { force: true });
}

module.exports = defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ],
  webServer: {
    command: 'node index.js',
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: false,
    timeout: 30000,
    env: {
      PORT: '3100',
      DB_PATH: dbFile,
      OTEL_ENABLED: 'false',
      JWT_SECRET: 'playwright-test-secret'
    }
  }
});
