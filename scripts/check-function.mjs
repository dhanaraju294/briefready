// Smoke test for the Vercel function, run the way Vercel runs it: each file compiled on its own
// to an ES module (no bundler), then imported by plain Node. Catches extensionless imports, JSON
// imports without attributes and anything else that only fails on a cold start in production.
//   node scripts/check-function.mjs
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const out = mkdtempSync(join(tmpdir(), "briefready-fn-"));
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};

try {
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.server.json", "--noEmit", "false", "--outDir", out, "--rootDir", ".", "--sourceMap", "false"], { stdio: "inherit" });
  copyFileSync("package.json", join(out, "package.json")); // "type": "module", as in the deployed function
  execFileSync("ln", ["-s", join(process.cwd(), "node_modules"), join(out, "node_modules")]);

  const mod = await import(pathToFileURL(join(out, "api", "review.js")).href);
  check(typeof mod.default?.fetch === "function", "api/review loads under Node ESM and exports { fetch }");

  delete process.env.GEMINI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.CEREBRAS_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  const post = (body, headers = {}) =>
    mod.default.fetch(new Request("https://briefready.test/api/review", { method: "POST", headers: { "content-type": "application/json", ...headers }, body }));

  const noKey = await post(JSON.stringify({ units: [{ id: "S1", text: "We need a website." }] }));
  check(noKey.status === 503, `no key → 503 (got ${noKey.status})`);
  const bad = await post("{not json");
  check(bad.status === 400, `malformed body → 400 (got ${bad.status})`);
  const get = await mod.default.fetch(new Request("https://briefready.test/api/review"));
  check(get.status === 405, `GET → 405 (got ${get.status})`);
  check(!/GEMINI|GROQ|CEREBRAS|OPENROUTER|sk-or|gsk_|AIza/i.test(await noKey.text()), "error body carries no key or provider detail");
} catch (e) {
  check(false, `function failed to load: ${e?.code ?? ""} ${e?.message ?? e}`);
} finally {
  rmSync(out, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
