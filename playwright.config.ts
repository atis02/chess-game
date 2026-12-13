import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);

/**
 * End-to-end tests run two independent browser contexts (two "people") against
 * a production build. By default the server uses the in-memory backend so the
 * suite runs without Supabase; set E2E_USE_SUPABASE=1 to test against the real
 * database configured in .env.local.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: process.env.E2E_USE_SUPABASE
    ? {
        // Uses the normal production build (`npm run build`) with .env.local.
        command: `npx next start -p ${PORT}`,
        url: `http://localhost:${PORT}`,
        reuseExistingServer: false,
        timeout: 120_000,
      }
    : {
        // Own build in .next-e2e with Supabase switched off, so the in-memory
        // backend and polling are used and the real build is left alone.
        command: `npx next build && npx next start -p ${PORT}`,
        url: `http://localhost:${PORT}`,
        reuseExistingServer: false,
        timeout: 300_000,
        env: {
          CHESS_BACKEND: "memory",
          CHESS_FAKE_COACH: "1",
          ANTHROPIC_API_KEY: "",
          GEMINI_API_KEY: "",
          NEXT_DIST_DIR: ".next-e2e",
          NEXT_PUBLIC_SUPABASE_URL: "",
          NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
        },
      },
});
