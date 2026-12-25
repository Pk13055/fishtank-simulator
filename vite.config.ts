import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The built page works from any folder of a host.
  base: './',
  // Scan only the game's page, not HTML in git-ignored folders.
  optimizeDeps: { entries: ['index.html'] },
  // three.js alone is larger than Vite's 500 kB default.
  build: { chunkSizeWarningLimit: 1500 },
  test: {
    include: ['tests/**/*.test.ts'],
    // Many tests simulate minutes of swimming: seconds on a quiet machine, twenty times that on a busy one.
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
});
