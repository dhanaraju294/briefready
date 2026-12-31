# Deploying BriefReady

BriefReady is a static Vite app plus one serverless function (`api/review.ts`). It is set up for Vercel. Nothing else is needed: no database, no storage and no other services.

## 1. Before the first deploy

1. Create an OpenRouter key at openrouter.ai.
2. In the OpenRouter account settings, set **Privacy → ZDR only**. The function also asks every request for zero-data-retention endpoints (`zdr: true`, `data_collection: "deny"`). The account setting is the second lock.
3. Run everything locally on Node 24:
   ```bash
   npm ci && npm run check && npm run e2e
   ```

## 2. Create the Vercel project

**From the dashboard:** Add New → Project → import the repository. Vercel detects Vite (build `npm run build`, output `dist`). Leave the defaults. The Node version comes from `"engines": { "node": "24.x" }` in `package.json`.

**Or from the CLI:**
```bash
npm i -g vercel
vercel link
vercel env add OPENROUTER_API_KEY production
vercel --prod
```

## 3. Environment variables (Production)

| Name | Value |
|---|---|
| `OPENROUTER_API_KEY` | the key from step 1 (required for AI review) |
| `OPENROUTER_MODEL` | optional; default `deepseek/deepseek-v4.1-flash` |
| `ALLOWED_ORIGINS` | optional; e.g. `https://briefready.vercel.app` (comma-separated exact origins) |

Do not prefix any of them with `VITE_`: that would put them in the browser bundle.

## 4. What `vercel.json` sets

- **Headers on every response:** the strict Content-Security-Policy, including `frame-ancestors 'none'`, which only works as a header; `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; a Permissions-Policy; and `Cross-Origin-Opener-Policy: same-origin`. A unit test keeps this CSP equal to the `<meta>` CSP in the build.
- **`api/review.ts`** has `maxDuration: 20`. The server's model deadline is 11 s and the browser falls back at 12.5 s, so the function never runs into Vercel's limit.

## 5. After deploying: checks

Run the same browser suite against the live URL. It also runs `e2e/live.spec.ts`, which checks the response headers and the function's error codes:

```bash
E2E_BASE_URL=https://<your-app>.vercel.app npm run e2e
```

Or by hand:

```bash
APP=https://<your-app>.vercel.app
curl -sI $APP/ | grep -iE 'content-security-policy|x-content-type|referrer-policy|cross-origin-opener'
curl -s -o /dev/null -w '%{http_code}\n' $APP/api/review                       # 405
curl -s -X POST -H 'content-type: application/json' -d '{"units":[]}' $APP/api/review   # {"error":"bad_request"}
curl -s -X POST -H 'content-type: application/json' \
  -d '{"units":[{"id":"S1","text":"We need a website for our bakery with home, menu and contact pages."}]}' \
  $APP/api/review | head -c 300                                                # {"review":…,"model":"…"}
```

Then open the site, review the bakery sample with Local-only **off**, and confirm:
- the header shows that AI review is on and the text is masked
- the browser console shows no CSP violation

## 6. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `/api/review` returns 500 with `ERR_MODULE_NOT_FOUND` in the function log | A relative import reachable from `api/` lacks its `.js` extension. `npm run check:function` catches this before deploying. |
| Every review says "AI review unavailable, showing rule-based review" | `OPENROUTER_API_KEY` is missing or wrong, the model does not support strict JSON-schema output, or the OpenRouter account has no credit (402). The function log shows the error code, never the request text. |
| `403 forbidden_origin` | `ALLOWED_ORIGINS` is set and does not list the site's exact origin. |
| `429 rate_limited` | The per-IP or global limit was hit. The browser falls back to the rules and shows the notice. |
| Fonts or styles missing | Something was loaded from another origin. The CSP allows only `'self'`, by design. |

## 7. Local production build without Vercel credentials

`vercel build` works offline with a placeholder project file. This is useful to inspect `.vercel/output`:

```bash
mkdir -p .vercel && echo '{"projectId":"prj_local","orgId":"team_local","settings":{"framework":"vite","nodeVersion":"24.x"}}' > .vercel/project.json
npx vercel build
```
