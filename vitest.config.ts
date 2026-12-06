import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "apps/web"),
      "next/server": path.resolve(__dirname, "apps/web/node_modules/next/server.js"),
    },
  },
  test: {
    include: ["tests/**/*.test.ts", "circuits/tests/**/*.test.ts", "apps/issuer/**/*.test.ts"],
    pool: "forks",
    fileParallelism: false,
    testTimeout: 60000,
  },
});
