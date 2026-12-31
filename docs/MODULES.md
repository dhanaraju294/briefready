# BriefReady build roadmap

Source of truth: `BriefReady_Round1_Plan_DAK_INNOVATORS.pdf` (Round 1 plan, 26 pages).
Every item in that plan maps to exactly one module below. We build one module per step, each completely and with tests, before starting the next.

Status: ✅ done · 🔨 in progress · ⬜ not started

| # | Module | Plan items covered | Status |
|---|---|---|---|
| 1 | Foundation, request intake and text engine | F1 input rules · Step 1 normalisation and span map · Source record · data contract (5.5) · **evidence units and citations** (redesign) | ✅ reworked |
| 2 | Rule scanner and vague-term lexicon | F5 (rule half, plus model-flag merge) · ISO/IEC/IEEE 29148 categories · ConText trigger lexicon (hedge, deferral, condition, negation, pseudo, terminate) | ✅ |
| 3 | Verifier and interpretation guard | Rules 1, 2 · F4 · I1 guard (ConText scope engine) · support check (added detail) · "Could not verify" list · slot contradictions | ✅ |
| 4 | Core-topic coverage and context packs | Rules 3, 4 · F6 · project type · I2 packs (first version) | ✅ |
| 5 | Rule-based extractor (local-only review) | F12 · F3 without AI · "No project request found" | ✅ |
| 6 | Masking | Privacy: emails, phones, token URLs, password-like strings → placeholders, restored on screen | ✅ |
| 7 | AI service through OpenRouter | `/api/review` · F3 · F5 (model half) · Zod + 1 retry · rate limit · timeout · no logging · fallback | ✅ |
| 8 | Question engine | Rule 7 · F8 · ranking ladder 5.4 · merge · cap 6 · options · ranking notes | ✅ |
| 9 | Brief, checklist and provenance | Rules 5, 6 · F7 · F10 · relabel and dismiss with reason | ✅ |
| 10 | State, storage and copy | F9 · F11 · Clear all · plain text and Markdown · Clipboard API + fallback | ✅ |
| 11 | Interface | F1 · F2 · I1 highlight · labels and counts · tabs · notices · responsive · WCAG 2.2 AA | ✅ |
| 12 | Client-reply round | I3 · answer matching by number, quote or topic · one field per answer · conflicts flagged · payments split into methods and provider | ✅ |
| 13 | Quality and delivery | ≥ 20 labelled fixtures · 7.4 metrics harness · Playwright e2e · axe-core · strict CSP · Vercel · README disclosures | ✅ (live deploy needs the team's Vercel account and OpenRouter key) |

## Full checklist from the plan

### Seven rules (4.1)
- [x] R1 No quote, no Confirmed: every point cites unit ids, so its quote is always the client's real text; the optional phrase is matched character for character, ignoring spacing and case (M1 units, citations and locate ✅; M3 verifier ✅)
- [x] R2 A quote is necessary, not sufficient: hedge, negation and condition around the quote block Confirmed (M2 cues ✅, M3 guard ✅)
- [x] R3 Missing is computed, never generated: fixed core topics (M4 ✅)
- [x] R4 A confirmed feature does not confirm its details (M4 ✅: 18 features, 20 key details)
- [x] R5 Suggestions never enter the brief: template from Confirmed only (M9 ✅: `buildBrief`; extractive lines via `clientWordsOnly`, else the client's quote)
- [x] R6 The user edits, the client decides: ✎ Added by you / ✎ Edited by you (M9 ✅: `reviseReview`, provenance on every line, row and question; text edits never change labels or coverage)
- [x] R7 At most six questions, ranked by rework, merged, answerable in one message (M8 ✅: `buildQuestions`, overflow kept, never more than six shown)

### Labels (4.2)
- [x] ✓ Confirmed: quote found, no hedge/negation/condition, adds no detail (M3 ✅)
- [x] ? Unclear: quote found, reason shown, linked to a question (M3 reason ✅, M8 ✅ `covers.points`)
- [x] ○ Missing: no verified item for the topic, shows To be confirmed (M4 ✅; M9 ✅ every Missing item has a To be confirmed field, tested)
- [x] ⊘ Out of scope: confirmed exclusion with quote (M3 ✅)
- [x] ✎ Added by you: kept in brief and copied text (M9 ✅ brief, checklist, questions; M10 ✅ copied text)
- [x] Core topics: deliverables · pages and features · content and who supplies it · deadline and dates · other responsibilities · constraints (budget, platform, hosting) · definition of done (M4 ✅)

### Workflow and input (4.3)
- [x] One request, up to 8,000 characters, clear errors (M1 ✅; M11 ✅ live counter with near and over states, Ctrl/⌘+Enter)
- [x] Built-in samples (M11 ✅: bakery, one-line, saree shop, clinic app; made up, no real clients)
- [x] Non-project text gets "No project request found" (M5; M7 ✅ uses the same result when the model returns not_a_request and the rules agree)
- [x] Relabel with a short reason, dismiss a flag, edit any line; each change tagged (M9 ✅: `ReviewEdits`, `changes`, `ignored`; M11 controls)
- [x] Plain text for WhatsApp, Markdown for email and docs; questions copy as a ready-to-send message (M10 ✅; buttons in M11)

### Verifier steps (5.3)
- [x] Step 1 normalisation: NFKC, curly quotes and dashes made plain, spaces collapsed, lower case, map back to original characters, exact start and end (M1 ✅)
- [x] Step 1 not found → no label, "Could not verify" list, out of brief and questions (M3 ✅)
- [x] Step 2 hedges (maybe, might, possibly, ideally, probably, if possible, later, not sure) → Unclear (M2 lexicon ✅, M3 guard ✅)
- [x] Step 2 negations (no, not, don't, without, no need) → Out of scope (M2 lexicon ✅, M3 guard ✅)
- [x] Step 2 conditions (if, unless, depending on) → Unclear (M2 lexicon ✅, M3 guard ✅)
- [x] Step 2 added detail: numbers, dates and names in the item must appear in the quote (M3 ✅)
- [x] Step 2 contradictions kept only if both quotes verify (M3 ✅)
- [x] Step 3 coverage for core topics and confirmed features' key details (M4 ✅)
- [x] Step 4 template outputs; on failure, timeout or invalid JSON (after one retry): "AI review unavailable, showing rule-based review" (fallback M7 ✅; templates M9 ✅)

### Vague terms (F5, 4.2 Unclear, 7.4 metric)
- [x] Rule lexicon in versioned JSON, seven ISO/IEC/IEEE 29148 categories, each flag with a reason and what to ask for (M2 ✅)
- [x] Coordinated terms shown as one flag ("clean and modern") (M2 ✅)
- [x] Model flags accepted only when found inside the cited unit; rule flag wins an overlap (M2 ✅, called from M7 ✅)
- [x] Dismiss a flag with a reason (M9 ✅)
- [x] ≥ 90% of annotated vague terms found on the frozen test set (M13 ✅: 95.8% on the first held-out run with rules alone, 100% after the post-hoc fixes; `docs/EVALUATION.md`)

### Ranking (5.4)
- [x] what → when → who → done → constraints → style; ties keep order of appearance; related gaps merge; cap six; options where possible (M8 ✅: one date question, one style question, merges in `questions.json`, `options` read from each question)

### Contract (5.5)
- [x] Zod `ModelReview` with unit-id citations, per-request id enum and portable strict JSON Schema; model cannot output "missing" (M1 ✅)
- [x] Code-added fields: span, check (matched / not_found / guarded), origin (request / client_reply / user) (types ✅ in M1; span, check and origin filled by M3 ✅; user edits M9 ✅ as `edit` and line provenance; replies M12 ✅ as `origin: "client_reply"` with `reply{effect, quote, spans}`)

### Privacy, security, oversight (6)
- [x] No accounts, no database; drafts in browser storage with visible Clear all (M10 ✅ storage and Clear all; button in M11)
- [x] Stateless server, bodies not logged (M7 ✅: no storage, no console output in any path, error bodies carry only a code)
- [x] Masking with placeholders, restored on screen (M6: `maskText`, `renderMaskedUnits`, `restoreReview`, `maskSummary`; M7 sends only masked units; M11 shows the summary)
- [x] Local-only switch (M5 engine: `reviewWithRules` with its notice; M11 adds the toggle)
- [x] API key only server-side; 8,000-character cap; per-IP rate limit; timeout (M7 ✅: key read only by the server, separation test; per-IP and global token buckets; 11 s deadline, 12.5 s in the browser since M13)
- [x] Prompt injection: delimited data, no tools, schema + verifier (M3 verifier ✅, M7 ✅; "not a request" needs the rules to agree)
- [x] Model output rendered as text, never HTML; strict CSP (M11 ✅: no `innerHTML` anywhere, React text only; meta CSP in the build with no inline script or style and `connect-src 'self'`; the same policy plus `frame-ancestors 'none'` as a header in `vercel.json`, kept equal by a test; checked with zero violations on the built app. M13 verifies the live deployment)
- [x] Nothing sent automatically; brief opens "Draft, not yet confirmed by client"; no confidence numbers (M9 ✅ brief header, no scores; M11 ✅: review only on the button, copy only on the button, the brief tab shows the status line)
- [x] Not colour alone; WCAG 2.2 AA with axe-core; announcements; text equivalent of highlight; plain polite questions (M8 ✅ questions; M11 ✅: every label has a word and a symbol, every mark a distinct underline style; axe-core clean on paste, review, relabel form, brief, checklist, questions and 390 px mobile; polite live region for copy, edits and selection; ARIA tabs with arrow, Home and End keys. M13 adds the Playwright run to CI)

### Improvements (7.2)
- [x] I1 Proof-linked labels: click-to-highlight with Matched indicator, one-line downgrade reasons (M3 reasons and spans ✅, M11 ✅: selecting a row outlines its quote in the request and announces it; selecting a mark selects its row)
- [x] I2 Context packs: website, e-commerce, mobile app; user can change type; "Not needed"; core topics always checked (M4 first version ✅; M11 ✅ type switch and Not needed buttons; the 80% relevance judgement needs the second annotator, see EVALUATION)
- [x] I3 Client-reply round: answered fields → ✓ Confirmed · client reply with quote; unanswered untouched; conflicts flagged (M12 ✅: "We use Razorpay." settles the provider, not methods or refunds; every reply update carries its quote; conflicts set both sides Unclear and add a question; brief, checklist and questions come from one revision; reply stored with the draft and removable)

### Metrics (7.4), checked in M13 (`npm run eval`, `docs/EVALUATION.md`; first run held-out → now post-hoc)
- [x] 0 Confirmed items without a verified quote (0 → 0 on the rules; 0 against an adversarial model that cites whole sentences and invents quotes)
- [x] 0 hedged or negated features labelled Confirmed (3 of 15 traps → 0 of 15, rules and adversarial; asserted in `eval/metrics.test.ts`)
- [x] 0 core topics absent but not shown as Missing (1 of 59 → 0 of 59)
- [x] ≥ 90% of annotated vague terms found (95.8% → 100%)
- [x] < 15 s from paste to copyable questions (e2e: 13.2 s in the worst case, when the AI never answers; under 1 s on the rule path)
- [ ] Second annotator and context-pack relevance (80% judged relevant): need the second human pass

## Changes since the Round 1 plan
- **Review redesign (see `docs/REVIEW_DESIGN.md`):** each review part rebuilt on an established method. Points cite numbered evidence units instead of copied quotes (grounded-citation pattern). The sentence splitter follows pragmatic_segmenter/pySBD and passes all 50 applicable Golden Rules. The guard follows ConText (trigger direction, scope to terminator, pseudo-triggers). Vague terms come from a code lexicon first. Missing, contradictions and questions stay deterministic. Every plan rule is kept.
- **LLM provider:** the plan named the Gemini API as "planned" and said the final model would be chosen after a cost, speed and data-terms check. We now route through **OpenRouter** (Module 7): its zero-data-retention routing was checked against its own documentation in Module 7, and the README disclosure says what it does and does not cover.
- **Runtime:** Node 24 LTS (Vitest 5 and fast-check 5 need Node 22.12 or newer).

## Strategy-document modules kept on the roadmap, not built
The plan (3.1) cut the earlier 17-module strategy down to what the problem statement asks for. These stay out of scope on purpose: approval workflows, version history, scope-change tracking, feasibility and effort estimates, dependency graphs, risk scoring, multi-message import, document uploads, multilingual input.

## Known extraction weaknesses
Found while building Modules 4–11, kept honest rather than tuned on test sets:
- Fixed in M13: "My nephew will send the photos" stays in Content from and Responsibilities, the second marked "also under Content from"; the content field and checklist row now list "Text: To be confirmed" when only the photos are settled (Rule 4), without adding a Missing item.
- "log in" and "Teachers will post the updates" not read as features or responsibilities; brand questions asked when adding to an existing site; event responsibilities; salon booking rules.
- "event schedule" read as a page; "provide **all** the content" Unclear because of the totality word ("I'll write all the text myself" leaves Content from To be confirmed).
- "No need for a web version right now" and "Maybe loyalty points later" not shown; a bare "Track"; "Blog" taken from "write the blog posts"; Excel listings data.
- "Messages from the form" yields a feature "From the form"; "We have a logo" yields a deliverable "Logo"; "Enquiries should come to info@…" does not settle "Where form messages go".
