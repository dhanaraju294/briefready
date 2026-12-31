/**
 * Imported first by the browser entry, before any schema is built.
 *
 * Zod 4 compiles object parsers with `new Function` when it can, and probes for that ability
 * with a caught `new Function("")`. Under this app's strict Content-Security-Policy (no
 * 'unsafe-eval') the probe is blocked and reported as a `securitypolicyviolation` even though
 * the error is swallowed. `jitless` turns both off; parsing stays the same, only interpreted.
 */
import { config } from "zod";

config({ jitless: true });
