import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/review/**/*.review.ts'],
    testTimeout: 5_000,
  },
});
