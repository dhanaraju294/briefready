/**
 * Vercel function for POST /api/review (Web-standard `fetch` export, Node.js runtime).
 * All logic lives in src/server; this file only reads the environment.
 *
 *   GEMINI_API_KEY       primary free-tier provider (defaults to gemini-3-flash-preview)
 *   GROQ_API_KEY         fallback provider (defaults to openai/gpt-oss-120b)
 *   CEREBRAS_API_KEY     fallback provider (defaults to gpt-oss-120b)
 *   OPENROUTER_API_KEY   fallback provider (defaults to nvidia/nemotron-3.5-super-vl:free)
 *   ALLOWED_ORIGINS      optional; comma-separated exact origins
 */
import { providersFromEnv } from "../src/server/providers.js";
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
      providers: providersFromEnv(process.env),
      allowedOrigins: origins,
      limiter,
    });
  },
};
