/**
 * Per-IP rate limit (plan 6: "per-IP rate limit"), as token buckets: each key holds up to
 * `burst` tokens and regains `perMinute` tokens a minute. A global bucket caps total use, so many
 * addresses together cannot drain the API credit.
 *
 * In memory, per server instance. That is enough for one dev server or a warm serverless
 * instance; a multi-region deployment would put the same buckets in a shared store (or use the
 * platform's firewall rate rules) without changing the interface.
 */

export interface BucketConfig {
  readonly burst: number;
  readonly perMinute: number;
}

export interface RateLimitConfig {
  readonly perIp: BucketConfig;
  readonly global: BucketConfig;
  /** Most keys kept; the least recently used are dropped first. */
  readonly maxKeys: number;
}

export const DEFAULT_RATE_LIMIT: RateLimitConfig = {
  perIp: { burst: 5, perMinute: 6 },
  global: { burst: 60, perMinute: 60 },
  maxKeys: 10_000,
};

export type RateDecision = { readonly ok: true } | { readonly ok: false; readonly retryAfter: number };

interface Bucket {
  tokens: number;
  at: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly global: Bucket;

  constructor(
    private readonly config: RateLimitConfig = DEFAULT_RATE_LIMIT,
    private readonly now: () => number = Date.now,
  ) {
    this.global = { tokens: config.global.burst, at: now() };
  }

  private refill(b: Bucket, c: BucketConfig, t: number): void {
    b.tokens = Math.min(c.burst, b.tokens + ((t - b.at) / 60_000) * c.perMinute);
    b.at = t;
  }

  private wait(b: Bucket, c: BucketConfig): number {
    return Math.max(1, Math.ceil(((1 - b.tokens) / c.perMinute) * 60));
  }

  /** Take one token for `key`, or say how many seconds to wait. */
  take(key: string): RateDecision {
    const t = this.now();
    let b = this.buckets.get(key);
    if (b) {
      this.buckets.delete(key); // re-inserted below: Map order is least recently used first
    } else {
      b = { tokens: this.config.perIp.burst, at: t };
      while (this.buckets.size >= this.config.maxKeys) {
        const oldest = this.buckets.keys().next().value;
        if (oldest === undefined) break;
        this.buckets.delete(oldest);
      }
    }
    this.buckets.set(key, b);
    this.refill(b, this.config.perIp, t);
    this.refill(this.global, this.config.global, t);
    if (b.tokens < 1) return { ok: false, retryAfter: this.wait(b, this.config.perIp) };
    if (this.global.tokens < 1) return { ok: false, retryAfter: this.wait(this.global, this.config.global) };
    b.tokens -= 1;
    this.global.tokens -= 1;
    return { ok: true };
  }

  get size(): number {
    return this.buckets.size;
  }
}
