import { defineConfig } from "vitest/config";

// Separate from vite.config.ts: the React Router plugin expects a full app build.
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["tests/setup.ts"],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
