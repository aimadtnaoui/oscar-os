import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/*.mysql.ts"],
    hookTimeout: 240_000,
    testTimeout: 15_000,
  },
});
