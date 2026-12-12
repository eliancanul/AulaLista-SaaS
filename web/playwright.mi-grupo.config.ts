import { defineConfig } from "@playwright/test";
import authConfig from "./playwright.auth.config";

const port = Number(process.env.AULALISTA_MI_GRUPO_E2E_PORT || "4176");
const baseURL = `http://localhost:${port}`;

// Run only through tests/mi_grupo_browser_integration.py against the production
// bundle (web/dist, built without VITE_ACENTA_DEMO) and real FastAPI + PostgreSQL 17.
export default defineConfig(authConfig, {
  testMatch: "mi-grupo.connected.ts",
  outputDir: "test-results/integration/mi-grupo",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    viewport: { width: 1280, height: 900 },
  },
  webServer: {
    command: `npx --no-install vite preview --host localhost --config tests/vite-auth.config.ts --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
