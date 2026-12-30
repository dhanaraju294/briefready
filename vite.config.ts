/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Must match REVIEW_API_PATH in src/service/contract.ts (a test checks this). */
const REVIEW_API_PATH = "/api/review";

/**
 * Dev-only POST /api/review. The handler is loaded with ssrLoadModule at request time, so this
 * config imports no app code. In production the same handler runs as api/review.ts on Vercel.
 */
function reviewApi(env: Record<string, string>): Plugin {
  const keys = {
    ...(env.OPENROUTER_API_KEY ? { OPENROUTER_API_KEY: env.OPENROUTER_API_KEY } : {}),
    ...(env.OPENROUTER_MODEL ? { OPENROUTER_MODEL: env.OPENROUTER_MODEL } : {}),
  };
  return {
    name: "briefready-review-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url ?? "").split("?")[0] !== REVIEW_API_PATH) return next();
        server
          .ssrLoadModule("/src/server/devMiddleware.ts")
          .then((m) => (m as typeof import("./src/server/devMiddleware")).serveReview(req, res, keys))
          .catch(next);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Prefix "" reads every variable into this server process only. Only VITE_* variables reach
  // the bundle, and the project uses none, so the key cannot be bundled.
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [react(), tailwindcss(), reviewApi(env)],
    server: { host: "0.0.0.0", allowedHosts: true },
    preview: { host: "0.0.0.0", allowedHosts: true },
    test: {
      globals: true,
      include: ["src/**/*.test.ts", "api/**/*.test.ts"],
      environment: "node",
    },
  };
});
