import { defineConfig } from "vitest/config"

// Many tests work on a real git repository, and starting git dozens of times takes several seconds on Windows.
export default defineConfig({ test: { testTimeout: 60_000, hookTimeout: 60_000 } })
