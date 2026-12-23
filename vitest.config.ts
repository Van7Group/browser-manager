import { defineConfig } from "vitest/config";

// Generous: one slow moment of a busy computer is not a mistake
export default defineConfig({ test: { testTimeout: 15_000, include: ["packages/**/*.test.ts", "scripts/*.test.ts", "apps/**/*.test.{ts,tsx}"] } });
