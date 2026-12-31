/**
 * Vercel function for POST /api/review (Web-standard `fetch` export, Node.js runtime).
 * All logic lives in src/server; this file only reads the environment.
 *
 *   OPENROUTER_API_KEY   required; server-only (never prefixed VITE_, so never bundled)
 *   OPENROUTER_MODEL     optional; defaults to DEFAULT_MODEL (compare models with `npm run eval:live`)
 *   ALLOWED_ORIGINS      optional; comma-separated exact origins
 */
import { handleReview } from "../src/server/review.js";
import { RateLimiter } from "../src/server/rateLimit.js";

const limiter = new RateLimiter();

const origins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export default {
  fetch(request: Request): Promise<Response> {
    return handleReview(request, {
      apiKey: process.env.OPENROUTER_API_KEY,
      ...(process.env.OPENROUTER_MODEL ? { model: process.env.OPENROUTER_MODEL } : {}),
      allowedOrigins: origins,
      limiter,
    });
  },
};
