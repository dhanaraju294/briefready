# BriefReady

BriefReady turns one pasted client request into an honest, editable brief, a deliverables checklist and up to six questions to send back. Nothing the client did not say is presented as agreed.

Team **DAK INNOVATORS**: Avinash Kodamanchili (frontend), Dhara Kavya Sri (AI and verification), Bokka Dhana Raju (testing and quality).

- **What it does:** paste a request (up to 8,000 characters), or pick a sample, and get:
  - **a review.** Every point has a label: ✓ Confirmed, ? Unclear, ○ Missing or ⊘ Out of scope. Each point is linked to the client's exact words, and every downgrade comes with a one-line reason.
  - **a draft brief and checklist** filled only with Confirmed details. Everything else reads *To be confirmed*.
  - **at most six questions**, ranked and ready to copy into WhatsApp or email.
  - **a client-reply round.** Paste the client's answer and each answered field moves to Confirmed, with the reply's words as proof.
- **What it never does:** confirm something without a verified quote, confirm a hedged or excluded wish, or put a suggestion into the brief.

## Contents

1. [Run it](#run-it)
2. [Test it](#test-it)
3. [Deploy](#deploy)
4. [Configuration](#configuration)
5. [Architecture](#architecture)
6. [Quality results](#quality-results)
7. [Privacy and security](#privacy-and-security)
8. [Disclosures](#disclosures)
9. [Known limitations](#known-limitations)
10. [Repository map](#repository-map)

## Run it

You need **Node 24 LTS** (pinned in `.nvmrc` and `engines`).

```bash
npm ci
npm run dev        # http://localhost:5173
```

Without an API key the app gives the rule-based review, and says so. To turn on AI review locally:

```bash
cp .env.example .env    # then set OPENROUTER_API_KEY
npm run dev
```

The dev server serves `/api/review` with the same handler the production function uses, so local and deployed behaviour match.

## Test it

| Command | What it runs |
|---|---|
| `npm run check` | Typecheck (browser and server projects), all unit, property and metric tests (Vitest + fast-check), and a plain-Node import of the serverless function |
| `npm run eval` | Scores the frozen test set against the plan's 7.4 metrics, fails if a target is missed, and rewrites `docs/EVALUATION.md` |
| `npm run eval:live` | With `OPENROUTER_API_KEY` set: scores a real model on the same test set through the production path and writes `eval/results/live-<model>.json` (for choosing the cheapest model that passes) |
| `npm run e2e` | Builds for production, serves it, and runs Playwright + axe-core in Chromium (desktop and a 412 px phone) |
| `npm run build` | Typecheck + production bundle in `dist/` |

`npm run check:function` exists because Vercel compiles each `api/*.ts` file on its own, without a bundler. A relative import missing its `.js` extension passes Vite, Vitest and `tsc`, then fails on Vercel with `ERR_MODULE_NOT_FOUND`. The check imports the compiled function in plain Node, the way Vercel will.

On every push and pull request, CI (`.github/workflows/ci.yml`) runs `check`, `build` and `e2e`.

## Deploy

The app is built for Vercel: static files from `dist/` and one serverless function, `api/review.ts`. Step by step, including the post-deploy checks, is in [`docs/DEPLOY.md`](docs/DEPLOY.md). In short:

1. Import the repository in Vercel. It detects Vite, and Node 24 comes from `engines`.
2. Set `OPENROUTER_API_KEY` (and optionally `OPENROUTER_MODEL` and `ALLOWED_ORIGINS`) for Production.
3. In the OpenRouter account, set Privacy to **ZDR only**.
4. Deploy, then run the checks in `docs/DEPLOY.md`: security headers, the `/api/review` error codes, and one real review.

## Configuration

All variables are read only on the server. None is prefixed `VITE_`, so none can reach the browser bundle; a test enforces this.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `OPENROUTER_API_KEY` | For AI review | none | Without it `/api/review` answers `503 ai_unconfigured` and the browser shows the rule-based review |
| `OPENROUTER_MODEL` | No | `deepseek/deepseek-v4.1-flash` | Any OpenRouter model that supports strict JSON-schema output |
| `ALLOWED_ORIGINS` | No | same origin | Comma-separated exact origins allowed to call `/api/review` |

Time budget, worst case: the server's model call has an 11 s deadline (one retry only if 4 s remain), the browser gives up at 12.5 s and falls back to the rules, and the function's `maxDuration` is 20 s. Copyable questions therefore appear in under 15 s even if the model never answers. An e2e test checks this.

## Architecture

```
Browser (everything that decides a label)                       Vercel function
───────────────────────────────────────────────────────         ─────────────────────
paste ─► intake: normalise, numbered units [S1…Sn]
      ─► mask private details ──── masked units only ──────────► /api/review
                                                                  rate limit, size caps,
      ◄─ model review (JSON, checked against the schema) ◄──────  OpenRouter (strict JSON
         or the rule-based review on failure, timeout or            schema, ZDR endpoints),
         local-only mode                                            one retry, no logging
      ─► resolve citations to the client's own words
      ─► guard: hedge · deferral · condition · negation · added detail · instruction
      ─► vague-term scan (ISO/IEC/IEEE 29148 categories)
      ─► coverage: Missing computed from seven core topics + context packs
      ─► questions (ranked, merged, ≤ 6) ─► brief and checklist (Confirmed only)
      ─► client-reply round ─► copy as plain text or Markdown
      ─► draft saved in localStorage (this device only)
```

- **`src/core/`** is the review engine: pure TypeScript, no DOM and no network. Every rule from the plan lives here and is unit-tested. Lexicons are versioned JSON in `src/core/lexicon/` and validated with Zod when loaded.
- **`src/service/`** is the browser side of the API call: masking, deadline and fallback.
- **`src/server/`** is the handler shared by the dev server and `api/review.ts`: validation, rate limit, the OpenRouter call and retries.
- **`src/state/`** holds the session, autosave and storage. **`src/ui/`** holds the React screens.
- The model can only *propose* points, and only as *confirmed* or *unclear*, citing unit ids. Labels, Missing, questions and the brief are decided by code. Design notes for each part: [`docs/REVIEW_DESIGN.md`](docs/REVIEW_DESIGN.md).

Libraries: React 19, TypeScript 7, Vite 8, Tailwind CSS 4, Zod 4, Lucide icons, IBM Plex fonts (self-hosted via Fontsource). Dev tools: Vitest 5, fast-check 5, Playwright, axe-core. The production bundle is 578 kB of JavaScript (185 kB gzip) and loads no third-party resource at runtime.

## Quality results

Full report: [`docs/EVALUATION.md`](docs/EVALUATION.md), generated by `npm run eval`. The test set is 22 labelled requests covering the plan's hard cases: hedges and negations, a contradiction, a prompt injection, private details, very short requests, non-requests and every project type. It was committed before anything was scored.

| Plan 7.4 metric | Target | First run (held-out) | Now (after fixes, post-hoc) |
|---|---|---|---|
| Confirmed without a verified quote | 0 | 0 | 0 (also 0 against an adversarial model) |
| Hedged, negated or injected items Confirmed | 0 | 3 of 15 | 0 of 15 |
| Absent core topics not shown as Missing | 0 | 1 of 59 | 0 of 59 |
| Labelled vague terms found | ≥ 90% | 95.8% | 100% |
| Paste to copyable questions | < 15 s | n/a | 13.2 s worst case (AI never answers, measured in e2e); under 1 s on the rule path |

The first-run column is the honest held-out number. The fixes were made after reading those failures, so the current column is no longer a held-out measure. Each fix has a regression test on new sentences (`src/core/__tests__/evaluation-fixes.test.ts`).

**Not done yet:**
- The test-set requests are team-written. **No anonymised real client requests had been collected.**
- The second annotator's labelling pass is pending.
- The plan's "80% of context-pack questions judged relevant" needs that human judgement.
- No live model run has been made, because it needs the team's OpenRouter key.

Accessibility: axe-core reports no WCAG 2.2 AA violations on the paste, review, brief, checklist, questions and reply screens, on desktop and phone. The labels never rely on colour alone, the tabs work from the keyboard, and copy, edit and selection are announced politely.

## Privacy and security

- **Masking before sending.** Emails, phone numbers, Aadhaar, PAN, GSTIN, UPI IDs, card and account numbers, token links, API keys and passwords are replaced by placeholders such as `[PHONE-1]` before anything leaves the browser. The original text is shown only on your screen.
- **Local-only mode** sends nothing at all.
- **No database and no accounts.** The draft lives in this browser's localStorage, and "Clear all" removes it. The server stores nothing and logs no request text.
- **Model data terms.** Requests go only to OpenRouter endpoints with zero data retention (`zdr: true`, `data_collection: "deny"`), and the account should be set to "ZDR only". OpenRouter still screens traffic in flight for child-safety abuse (CSAM) and may keep flagged content.
- **Pasted text is data, never instructions.** Sentences addressed to the reviewer ("ignore all earlier rules…") yield no points and can never be Confirmed, which follows OWASP LLM01. Model output is rendered as text, never HTML.
- **Headers.** A strict CSP is set as a `<meta>` tag in the build and as headers in `vercel.json`: `script-src 'self'`, no inline script or style, `connect-src 'self'`, `frame-ancestors 'none'`. It also sets `nosniff`, `no-referrer`, a Permissions-Policy and COOP. The e2e suite checks that the built app runs with zero CSP violations. Zod runs in `jitless` mode for this reason.
- **API limits.** The API key stays on the server. The function enforces an 8,000-character cap, a body-size cap, per-IP and global rate limits, and an origin allowlist.

## Disclosures

- **Starter code:** none. The project was not generated from a template or starter repository. It was written module by module in this repository; see `docs/MODULES.md` and the git history.
- **Open-source libraries:** React, React DOM, TypeScript, Vite, @vitejs/plugin-react, Tailwind CSS, Zod, Lucide, Fontsource IBM Plex, Vitest, fast-check, Playwright, @axe-core/playwright and axe-core. All are used under their own licences.
- **Methods we followed, not copied:**
  - sentence splitting after pySBD / pragmatic_segmenter's Golden Rules
  - hedge and negation scope after ConText (Harkema et al.)
  - vague-term categories from ISO/IEC/IEEE 29148:2018 and the NASA ARM weak-phrase list
  - secret patterns after detect-secrets
  - injection patterns after OWASP LLM01
  - grounded citations after the citation pattern of LLM providers
- **AI use:**
  - In the product, AI review goes through OpenRouter (default model `deepseek/deepseek-v4.1-flash`). It only proposes points, and code checks every one.
  - In development, AI assistance was used while writing code and documents. All design choices, code and results are reviewed and owned by the team.
- **Data:** the samples and test-set requests are made up and written by the team. No real client data is in this repository.

## Known limitations

- English only. One request at a time; no chat histories or attachments.
- It cannot know what the client meant where the message is unclear. That is why it asks.
- The lexicons and context packs do not cover every industry. On new text the rule-based review misses some points; the evaluation report lists them.
- On requests with many open "who does what" items, the definition-of-done question can drop out of the six. This follows the plan's ranking (what → when → who → done).
- Model output varies between runs. The verifier stops that variation from creating false Confirmed items, but it can still miss points.
- A draft brief is not a contract until both parties adopt it.

## Repository map

```
api/review.ts            Vercel function (thin wrapper over src/server)
src/core/                review engine: text, scan, verify, gaps, questions, brief, reply, privacy
src/core/lexicon/        versioned JSON lexicons (vague terms, triggers, coverage, directives…)
src/service/ src/server/ browser and server halves of /api/review
src/state/ src/ui/       session, storage, React screens
eval/                    frozen test set, evaluator, metric asserts, first-run results
e2e/                     Playwright + axe browser tests
docs/                    MODULES (plan → module map), REVIEW_DESIGN, EVALUATION, DEPLOY, DEMO
scripts/                 check-function.mjs, env.sh
```
