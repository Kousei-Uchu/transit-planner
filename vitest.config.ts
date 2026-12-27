import { configDefaults, defineConfig } from 'vitest/config';

// The browser tests in e2e/ are run by Playwright (npm run e2e), not by vitest.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, 'e2e/**'] },
});
