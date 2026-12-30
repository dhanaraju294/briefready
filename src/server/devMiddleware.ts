/**
 * POST /api/review inside the Vite dev server, so the browser always calls a relative URL on its
 * own origin (no localhost, no CORS) and the key stays in the server process.
 *
 * Loaded by vite.config.ts through `server.ssrLoadModule`, so the config itself imports no app
 * code and server edits reload without a restart. Node request → Web Request → the handler the
 * Vercel function uses → Node response.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { RateLimiter } from "./rateLimit";
import { handleReview } from "./review";

export interface DevApiEnv {
  readonly OPENROUTER_API_KEY?: string;
  readonly OPENROUTER_MODEL?: string;
}

/** One limiter for the life of this module instance (it is reloaded only when server code changes). */
const limiter = new RateLimiter();

export function toWebRequest(req: IncomingMessage, signal: AbortSignal): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined || k.startsWith(":")) continue;
    for (const one of Array.isArray(v) ? v : [v]) headers.append(k, one);
  }
  const method = req.method ?? "GET";
  const init: RequestInit & { duplex?: "half" } = { method, headers, signal };
  if (method !== "GET" && method !== "HEAD") {
    init.body = Readable.toWeb(req) as ReadableStream<Uint8Array>;
    init.duplex = "half";
  }
  return new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, init);
}

export async function sendWebResponse(res: ServerResponse, r: Response): Promise<void> {
  res.statusCode = r.status;
  r.headers.forEach((v, k) => res.setHeader(k, v));
  res.end(Buffer.from(await r.arrayBuffer()));
}

export async function serveReview(req: IncomingMessage, res: ServerResponse, env: DevApiEnv): Promise<void> {
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) abort.abort();
  });
  try {
    const r = await handleReview(toWebRequest(req, abort.signal), {
      apiKey: env.OPENROUTER_API_KEY,
      ...(env.OPENROUTER_MODEL ? { model: env.OPENROUTER_MODEL } : {}),
      limiter,
      clientIp: () => req.socket.remoteAddress ?? "local",
    });
    await sendWebResponse(res, r);
  } catch {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
    }
    res.end('{"error":"upstream_unavailable"}');
  }
}
