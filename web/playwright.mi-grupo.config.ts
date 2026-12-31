import { defineConfig } from "@playwright/test";
import authConfig from "./playwright.auth.config";

// Serves the compiled production bundle (web/dist, no VITE_ACENTA_DEMO) through
// vite preview proxying /auth, /scopes and /__test__ to the real FastAPI + PG17 server.
// Keep screenshots, traces and videos disabled so synthetic auth data is never persisted.
export default defineConfig(authConfig, {
  testMatch: "mi-grupo.connected.ts",
  outputDir: "test-results/integration/mi-grupo",
  timeout: 120_000,
  use: { viewport: { width: 1280, height: 900 } },
  webServer: {
    command:
      "npx --no-install vite preview --host localhost --config tests/vite-auth.config.ts --port 4175 --strictPort",
    url: "http://localhost:4175",
    reuseExistingServer: false,
  },
});
