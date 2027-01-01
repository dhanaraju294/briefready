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
    ...(env.GEMINI_API_KEY ? { GEMINI_API_KEY: env.GEMINI_API_KEY } : {}),
    ...(env.GEMINI_MODEL ? { GEMINI_MODEL: env.GEMINI_MODEL } : {}),
    ...(env.GROQ_API_KEY ? { GROQ_API_KEY: env.GROQ_API_KEY } : {}),
    ...(env.GROQ_MODEL ? { GROQ_MODEL: env.GROQ_MODEL } : {}),
    ...(env.CEREBRAS_API_KEY ? { CEREBRAS_API_KEY: env.CEREBRAS_API_KEY } : {}),
    ...(env.CEREBRAS_MODEL ? { CEREBRAS_MODEL: env.CEREBRAS_MODEL } : {}),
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

/**
 * Strict Content-Security-Policy for the built app (plan 6: "model output rendered as text, never
 * HTML; strict content security policy"). Only same-origin scripts, styles, fonts and requests;
 * no inline code, no eval, no plugins, no base or form targets. The same policy, plus
 * frame-ancestors (which a meta tag cannot carry), is sent as a header by vercel.json; a test
 * keeps the two equal. The dev server is left without it because hot reload injects inline code.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "manifest-src 'self'",
].join("; ");

function strictCsp(): Plugin {
  return {
    name: "briefready-csp",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      // Right after <meta charset>, before any script or stylesheet it has to govern.
      handler: (html) =>
        html.replace(
          /<meta charset="UTF-8" \/>/u,
          `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <meta name="referrer" content="no-referrer" />`,
        ),
    },
  };
}

export default defineConfig(({ mode }) => {
  // Prefix "" reads every variable into this server process only. Only VITE_* variables reach
  // the bundle, and the project uses none, so the key cannot be bundled.
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [react(), tailwindcss(), reviewApi(env), strictCsp()],
    // One bundle (~170 KB gzipped: React, Zod, the review engine and its lexicons), loaded once.
    build: { chunkSizeWarningLimit: 640 },
    server: { host: "0.0.0.0", allowedHosts: true },
    preview: { host: "0.0.0.0", allowedHosts: true },
    test: {
      globals: true,
      include: ["src/**/*.test.ts", "api/**/*.test.ts", "eval/**/*.test.ts"],
      environment: "node",
    },
  };
});
