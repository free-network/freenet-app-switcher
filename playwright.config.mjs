import { defineConfig } from '@playwright/test';
import { createRequire } from 'node:module';

// The Nix dev shell ships browsers for one exact Playwright version.
const pwVersion = createRequire(import.meta.url)('@playwright/test/package.json').version;
const nixVersion = process.env.PLAYWRIGHT_NIX_VERSION;
if (nixVersion && nixVersion !== pwVersion) {
  throw new Error(`@playwright/test ${pwVersion} != nixpkgs playwright-driver ${nixVersion}; pin package.json to ${nixVersion}`);
}

export default defineConfig({
  testDir: 'tests',
  globalSetup: './tests/freenet-node.mjs',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  reporter: [['list']],
  use: { headless: true, trace: 'retain-on-failure' },
  // WebKit is left out: Playwright cannot load extensions into it.
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
  ],
});
