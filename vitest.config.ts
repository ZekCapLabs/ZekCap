import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "circuits/tests/**/*.test.ts", "apps/issuer/**/*.test.ts"],
    testTimeout: 60000,
  },
});
