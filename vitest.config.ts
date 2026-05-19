import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // E2E tests use a shared port/db file — keep them sequential.
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
  },
});
