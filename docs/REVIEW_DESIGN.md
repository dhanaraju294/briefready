# Review engine: redesign

The review is the product: every point it shows must be traceable to the client's own words, and every label must be decided by checks we can test. This note rebuilds each part of the review from its core problem. For each part it gives the problem, how established tools solve it, what BriefReady does, and what it costs.

Nothing from the Round 1 plan is dropped. The seven rules, the five labels, the guard, Missing computed by code, the six-question cap, masking and the fallback all stay. What changes is *how* they are done: simpler mechanisms that are harder to get wrong.

Status: parts 1–3 are built and tested (Module 1, reworked). Part 7 and the trigger lexicon are built and tested (Module 2). Parts 5, 6 and 9 are built and tested (Module 3). Part 8 is built and tested (Module 4). Part 10 is built and tested (Module 5). Part 11b is built and tested (Module 6). Part 4 is built and tested (Module 7). Part 11 is built and tested (Module 8). Part 12 is built and tested (Module 9). Part 13 is built and tested (Module 10). Part 12b is the design for Module 12.

---

## The pipeline at a glance

```
paste ─► intake ─► units [S1..Sn] ─► mask ─► reviewer ─► resolve citations ─► support check ─► guard ─► final label
                                              │  (AI via OpenRouter,                                         │
                                              │   or rule-based fallback)                                    ▼
                                              └──────────────────────────────── vague-term scan ─► coverage (Missing) ─► questions ─► brief
```

- The **reviewer** proposes points. It can say *confirmed* or *unclear* and must cite unit ids.
- **Code decides every final label.** Code can only lower a label (Confirmed → Unclear), move a point to Out of scope when a negation covers it, or drop it to "Could not verify". It can never raise one.
- The rule-based fallback produces the same proposal shape, so everything after the reviewer is the same code path, whether AI is on or off.

---

## 1. Evidence units and citations (built)

**Problem.** Rule 1 says "no quote, no Confirmed". Asking a model to copy quotes word for word is fragile: models paraphrase, fix typos, merge sentences, and spend output tokens repeating text. Every paraphrase becomes a "Could not verify" item, which loses real points.

**How it is done professionally.** Grounded-citation APIs, Anthropic's Citations feature being the clearest public example, cut the source document into sentences (or caller-defined chunks) *before* the model sees it. The model cites chunk indices. The API then fills in the cited text from the source, so the cited text is always real. Citations cost few output tokens because the quote is not generated.

**What BriefReady does.**
- `buildUnits()` cuts each source into numbered units, `S1..Sn` for the request and `R1..Rn` for a client reply. Each unit is one sentence, one list item or one line, and keeps its exact offsets.
- Sentences longer than 240 characters are packed into several units at clause boundaries. A run-on message with no punctuation is cut at spaces.
- The model sees `[S1] Hi!`, `[S2] We need a simple website …` and cites `units: ["S2"]`, plus an optional `phrase` for precision.
- `resolveCitation()` turns ids into exact spans and text:
  - The ids are the proof. Unknown ids are rejected.
  - The phrase is checked with the strict locator (part 3). If it matches inside the cited units, the highlight and the guard use it. If it does not match, the whole unit is used and a note is recorded. A wrong phrase can only make a highlight wider; it cannot create evidence.
  - A wrong id is rescued only by a phrase that occurs exactly once in the source (marked "relocated"). A phrase that occurs several times is never guessed.
- **Constrained decoding.** The response schema is built per request, with the real unit ids as an enum (`modelReviewJsonSchema(unitIds)`). On providers with strict structured outputs, an invalid id cannot be generated at all. Zod re-validates on our side either way.
- **Injection defence.** Any `[S9]`-looking label inside the client's text is defused with a full-width bracket. NFKC folds it back, so phrases still match.

**Cost.** Zero extra calls. Output is shorter: about 3 tokens per citation instead of about 15 for a quote.

## 2. Sentence segmentation (built)

**Problem.** Units are only as good as the sentence splitter. Splitting "Rs. 50,000" or "Dr. Rao" breaks a point in two. Merging "Maybe online ordering later, not now." with the next sentence lets a hedge leak onto the wrong point.

**How it is done professionally.** pragmatic_segmenter (Ruby) and its port pySBD (Python, EMNLP 2020) are rule-based and deliberately conservative: when a boundary is ambiguous, they do not split. They are measured on the English "Golden Rules", 52 hard cases such as abbreviations, initials, U.S., a.m./p.m., lists, ellipses, quotes, URLs and e-mails. Their weakness for us: they rewrite the text (placeholders, cleaning), which breaks character offsets. pySBD is also no longer maintained.

**What BriefReady does.** `splitSentences()` re-implements the same rule set without ever rewriting the text, so every sentence is an exact slice of what was pasted.
- A line break always ends a sentence: in chat and e-mail a line break is deliberate. That is the one intentional difference from the Golden Rules, which include two PDF-only line-break cases (rules 40 and 41).
- Parentheticals stay whole. Inline lists ("1. Home 2. Menu", "a. … b. …", "• … •") split into items.
- Sentence-starter logic decides "U.S. How" (split) against "U.S. Government" (no split), and "etc. We" against "vs. Google". The same applies to Indian forms: Rs., Smt., Shri, No., months, a.m./p.m.

**Measured** on the 50 Golden Rules that apply to chat text, plus 12 client-request cases (Indian money and dates, lower-case chat, bullets, inline lists):

| Splitter | Golden Rules | Client-request cases |
|---|---|---|
| **BriefReady `splitSentences` (new)** | **50 / 50**, including rule 18, the "holy grail" | **12 / 12** |
| Browser `Intl.Segmenter` (ICU) | 29 / 50 | 8 / 12 |
| `sbd` 1.0.19 (npm) | 29 / 50 | 8 / 12 |
| BriefReady splitter before the rework | 24 / 50 | 9 / 12 |

Property tests on random text check three invariants: every sentence is an exact slice; together the sentences cover every visible character exactly once; and a surrogate pair is never split. A full 8,000-character request is segmented in well under 50 ms.

**Cost.** None: pure code, no dependency.

## 3. Phrase verification (built, unchanged)

The strict locator from Module 1 stays: NFKC normalisation, quote and dash folding, whitespace and case insensitivity, whole-word boundaries, and an exact map back to original offsets. There is no fuzzy matching, because a paraphrase is not proof. Its role is now narrower: it checks the optional `phrase` and the reply round's quotes. The unit id carries the proof.

## 4. The AI call (Module 7, built)

**Problem.** We need one cheap, fast, schema-valid call that never leaks the client's text, cannot be steered by the text it reads, and degrades gracefully.

**How it is done professionally.** Structured outputs with a JSON Schema in strict mode, validated again on receipt. Provider routing that only uses endpoints supporting the requested parameters, and zero-data-retention routing for private text. Instructions are kept apart from untrusted data (OWASP LLM01). An invalid answer gets one "re-ask" that shows the model its answer and the validation errors (the Instructor pattern). Upstream error handling follows the provider's documented error shape.

**What BriefReady does.**

*Request* (`src/server/openrouter.ts`). One OpenRouter Chat Completions call:
- `response_format: json_schema`, `strict: true`, with the per-request schema. The unit ids are an enum, all fields are required, `additionalProperties: false`, and length keywords are removed for portability; Zod enforces lengths afterwards.
- `provider: { require_parameters: true, zdr: true, data_collection: "deny" }`: only zero-data-retention endpoints that support every parameter we send.
- `temperature: 0` and reasoning off or minimal, set per model from a small profile table. Models with mandatory reasoning do not accept temperature, and `require_parameters` would exclude every endpoint for them, so temperature is not sent to those models.
- `max_tokens` 4,000, no streaming, no tools, no plugins.

*Prompt* (`src/core/ai/prompt.ts`, `PROMPT_VERSION`). A fixed system message holds every instruction. It covers topics, firm versus hedged, deferred, conditional or open wording, exclusions, "a confirmed feature does not confirm its details", copying placeholders as written, and treating the data block as data only. The user message holds only the masked units inside `<client_message>…</client_message>`. Units are re-rendered on the server: fake `[S9]` labels are defused, line breaks are flattened, and any text resembling the closing tag is broken, so a client message cannot add a unit, a line or an instruction.

*Endpoint* (`src/server/review.ts`, Web-standard `Request → Response`). Vercel runs it as `api/review.ts`; the dev server runs the same function through `ssrLoadModule`. Checks run in this order:

| Check | Answer |
|---|---|
| Method is not POST | 405 `method_not_allowed`, `Allow: POST` |
| Another site's page (`Sec-Fetch-Site: cross-site`), or an origin not on `ALLOWED_ORIGINS` | 403 `forbidden_origin` |
| Not `application/json` | 415 |
| Body over 128 KB (declared or streamed), invalid UTF-8 or JSON, or the units fail the shared schema (ids `S1`/`R1`…, unique, at most 600 characters each, at most 16,000 in total) | 413 / 400 |
| No `OPENROUTER_API_KEY` | 503 `ai_unconfigured` (nothing is sent) |
| Per-IP token bucket (burst 5, 6 a minute) or global bucket (60 a minute) empty | 429 `rate_limited` with `Retry-After` |
| 11 s deadline for the whole call, retry included; the browser gives up at 12.5 s, so the worst case stays under the plan's 15 s (Module 13) | 504 `timeout` |

*Answer handling.* Errors are read from the HTTP status and also from inside a 200 body (top-level `error`, or `choices[0].error` mid-generation). A cut-off, filtered, refused or empty answer counts as unavailable.

| Upstream result | Action |
|---|---|
| 400, 401, 402, 403 (request, key, credit, guardrail) | No retry; 502 `upstream_rejected` |
| 429 | No retry; 503 with the upstream `Retry-After` |
| 502, 503, network error, empty answer | One retry, if at least 5 s of the deadline is left |
| Answer fails JSON or the Zod schema | One retry that adds the model's answer and the list of problems ("items[0].units[0]: Invalid option"), then 502 `invalid_output` |

There is one retry in total, never two. Success answers `{ review, model }`. Every answer is `Cache-Control: no-store`, and error bodies carry only a code.

*Stateless and silent.* Nothing is stored. Nothing is logged: a test silences every console method across success, error, timeout and missing-key paths, and asserts none was called. Observability is an optional hook that receives codes, attempt counts and milliseconds, never text.

*The key stays on the server.* The key is read only by `api/review.ts` and the dev server, never with a `VITE_` prefix. A test scans every browser-side file for imports of server code and for the key's name, and the production bundle is checked for OpenRouter strings.

*Browser service* (`src/service/review.ts`, `runReview`):
1. Analyse the text.
2. In local-only mode, use the rules: nothing is sent and the local-only notice is shown.
3. Mask, then send only `{id, text}` for each masked unit. No original text and no offsets are sent.
4. Zod-check the answer again with the same per-request schema.
5. `restoreReview` puts the hidden values back.
6. The verifier, model vague-term merge and coverage run (`src/core/ai/assemble.ts`).

Any failure gives the rule review with "AI review unavailable, showing rule-based review" and a recorded reason: `not_configured`, `rate_limited`, `timeout`, `unavailable`, `invalid_output` or `disagreement`. Cancelling (the user edited the text) rejects instead of showing a fallback. Both paths return one `ReviewOutcome`, so the brief, questions and interface do not care which path ran.

*"No project request found" needs two readers.* Hiding the whole review is the strongest thing a model could make us do, and an injected "this is not a request" is the cheapest attack. The outcome is "not a request" only when the rules also find no request. If the model says "not a request" and the rules see one, the model's answer is dropped and the rule review is shown (`disagreement`). A project type chosen by the user always means there is a project.

*Model choice is measured, not guessed.* The default until Module 13 is `deepseek/deepseek-v4.1-flash`. It was picked from the live endpoint list (Dec 2026): it has the most ZDR endpoints that support both structured outputs and temperature, a low price, and reasoning that can be switched off. Google models may be unavailable when the account is set to "ZDR only", because Vertex now requires Safety Retention. `OPENROUTER_MODEL` overrides the default. `npm run eval:live` (Module 13) scores a candidate on the frozen test set through the production path, on the plan's metrics (0 unverified Confirmed, 0 hedged or negated Confirmed, vague-term recall, under 15 s), so the cheapest model that passes can be picked. It needs the team's key; no live comparison has been run yet. A typical request is under 3k input tokens and about 1k output tokens.

*Disclosure.* OpenRouter's ZDR still screens all traffic in flight for CSAM. A self-serve account also allows "Safety Retention" endpoints unless Privacy is set to "ZDR only". The deployment sets "ZDR only", and the README says so.

*Tests:* 65 new tests: prompt isolation, strict-schema shape, parsing, assembly, every handler check, the retry budget, upstream error mapping, deadline, silence, the dev adapter, rate limiting, bundle separation, and the full browser → handler → fake model chain, which asserts that no phone number, email or offset leaves the device.

## 5. Interpretation guard (Module 3, built)

**Problem.** A real quote is necessary, not sufficient (Rule 2). "Maybe online ordering later" contains "online ordering" but does not confirm it. Naive "is a hedge word in the same clause" checks fail both ways: "No later than 15 Jan" is a firm deadline, not a negation, and "not sure about the blog, but we need a menu" must not hedge the menu.

**How it is done professionally.** NegEx and its successor ConText (clinical NLP; medspaCy is the maintained implementation) solve exactly this for "no evidence of pneumonia":
- **Triggers** carry a category and a direction (forward, backward or both).
- **Scope** runs from the trigger to the end of the sentence or to the first termination term ("but", "however", "except", …), not to a fixed word window. medspaCy adds `max_scope` for short triggers.
- **Pseudo-triggers** look like triggers but are not ("no change in", "not only"). The longest match wins.
- A second modifier of the same category limits the first one's scope.

**What BriefReady does** (`src/core/verify/guard.ts`, `verify.ts`):
- **Focus words.** The guard judges the point's own words inside the citation ("menu" in "We need a menu page, maybe a blog"), not the whole sentence, so a hedge on one item never spills onto another. With no point words in the citation (a citation of "not now" itself), it judges the cited words.
- **Scope.**
  - Forward triggers reach to the sentence end and stop at a terminator, a `;`, a contrast clause or the next trigger of the same category.
  - Backward triggers stay in their clause. When the trigger stands alone (", not now"), they reach into the clause before, and over short verb-less list fragments ("Gallery, shop — up to you").
  - Bare negators ("no", "not", "never", "without") reach only their noun phrase and stop at a preposition. So "no broken link on the gallery" says nothing against the gallery.
  - A sentence that is only a hedge ("A shop? Maybe.") answers the sentence before it.
- **Decision.**
  - Hedge, deferral or condition → Unclear.
  - Negation → Out of scope.
  - Both → Unclear: "Maybe online ordering later, not now" makes future online ordering Unclear and online ordering *for now* Out of scope, exactly as in Walkthrough B.
  - An exclusion point needs a negation that reaches it and is not itself hedged in its clause ("Maybe no blog" → Unclear).
- **Reasons.** Every downgrade has one plain line and the trigger's span: "The client wrote “Maybe” before this, so it is not settled." The interface highlights both.
- **Labels only go down.** The reviewer's own Unclear is kept, with its reason shown separately. Code never raises a label.

| Category | Effect | Example triggers (`context-triggers.json` v1.0.2) |
|---|---|---|
| HEDGE | → Unclear | maybe, might, possibly, perhaps, probably, ideally, hopefully, if possible, not sure, would be nice to have, optional, we'll see, up to you, TBD |
| DEFERRAL | → Unclear | later, in future, eventually, phase 2, v2, after launch, down the line |
| CONDITION | → Unclear | if, unless, depending on, provided that, as long as, subject to, if budget allows |
| NEGATION | → Out of scope | no, not, don't, without, no need for, skip, leave out, except, not needed, not now |
| PSEUDO | ignored | no later than, no more than, not only, no problem, don't forget, without doubt, can't wait, if any |
| TERMINATE | ends scope | but, however, although, though, whereas, apart from, also; `;` and a contrast clause |

**Measured** (labels are ours):

| Set | When written | Cases | Result |
|---|---|---|---|
| I1 test set | with the code | 20 hedged or negated features | 20/20 not Confirmed, trigger highlighted |
| Walkthroughs and scope cases | with the code | 46 | all pass |
| **Held-out** | after the code and lexicon v1.0.1 were frozen | **30** (21 guarded, 9 plain controls) | **30/30**, 0 guarded points Confirmed, 0 controls downgraded |
| Stress probes | after the held-out score, aimed at known ConText failure types | 12 | 8/12 at first; all 12 after three general fixes (idiom pseudo-triggers, bare-negator scope, hedge-only sentence) |
| Property tests | generated | 300+ | a hedge or negation before any feature list never yields Confirmed |

The held-out score was taken before the stress fixes and re-checked after them, with no change. The plan's metric (0 hedged or negated features labelled Confirmed) is re-measured in Module 13 on the independent test set.

**Cost.** None: deterministic code. Under 1 ms per point.

## 6. Support check: "the interpretation adds detail" (Module 3, built)

**Problem.** A model can cite the right sentence and still add a detail ("Deadline 15 January 2027", when the client never gave a year), or cite the wrong sentence.

**How it is done professionally.** Attribution checking (the AIS framework; faithfulness checks in evaluation tools) asks whether the cited text supports the claim, usually with an NLI model. That costs a second model call per review.

**What BriefReady does** (`src/core/verify/support.ts`). A deterministic, conservative check that needs no second call:
1. Every **number, amount, date, month, e-mail, web address and name** in the point must appear in the client's words, compared in canonical form.
   - "₹50k" = "Rs. 50,000" = 50000; "2 lakhs" = "₹2,00,000"; "three" = 3.
   - "15/01/2027" = "15 January 2027": day first, the Indian convention. A missing year stays missing.
   - "may" counts as the month only next to a number.
   - Numbers and dates are checked against the cited phrase. Names are checked against the cited sentence.
2. At least one **content word** of the point must appear in the cited words, compared by a light stem. Label words such as "Deadline" or "Pages" do not count. A failure means the wrong sentence was cited, so the point goes to "Could not verify".
- An added detail lowers the point to Unclear: "The interpretation adds detail the client did not write: “2027”." The point is never silently dropped.

## 7. Vague terms (Module 2, built)

**Problem.** Find "modern", "quickly", "user-friendly", "etc.", "best" with at least 90% recall, and place each in an ISO/IEC/IEEE 29148 category.

**How it is done professionally.**
- **Requirements-quality tools.** NASA's ARM tool (Wilson, Rosenberg and Hyatt, 1996–97) and its successors scan for published weak-phrase lists: adequate, as appropriate, timely, but not limited to, and so on. Femmer et al.'s Smella adds smell dictionaries and comparative and superlative patterns. The trade-off is well known: Femmer reports 59% precision and 82% recall.
- **Matching.** Production NLP uses a token-trie phrase matcher (spaCy's PhraseMatcher) with longest-match-wins overlap pruning.

**What BriefReady does.**
- **Lexicon.** `src/core/lexicon/vague-terms.json`, versioned (v1.1.0) and validated with Zod when it loads. It covers:
  - the seven ISO categories, each with a "why" and an "ask"
  - the ARM weak phrases
  - client and design-brief vocabulary
  - exception phrases
- **Matcher.** `src/core/scan/matcher.ts`, a token trie.
  - Whole tokens, case-insensitive. A match never crosses punctuation or a line break.
  - `{num}` and `{any}` slots ("around {num}", "more {any}").
  - The longest match wins. Exceptions take part in the contest and are then removed, which handles "all the best", "best before", "at the latest" and "no more than".
- **General rules** instead of word-by-word growth:
  - **Adverb forms** are derived by English spelling rules: smooth → smoothly, easy → easily. Discourse adverbs such as "simply" and "usually" are excluded.
  - **Degree words.** Linguistically, vagueness lives in gradable words, and "very" or "too" only fits a gradable word. So "very/too/extremely X" widens a known term or flags an unknown X. A stop list keeps "really need" and "very much" quiet.
- **Name check.** "Modern Bakery" and "Clean Cakes Pvt Ltd" are names, not styles.
- **Flags.** Coordinated hits of one category in one unit become one flag: "clean and modern".
- **Model half.** `mergeModelVagueTerms()` accepts a model term only if it is found exactly inside the unit it cites and no rule hit covers it. The rule hit wins any overlap, because its category and reason are tested.
- **Triggers for the guard.** `src/core/lexicon/context-triggers.json` (v1.0.0 at Module 2; v1.0.2 after Module 3 added pseudo-triggers and "would be nice to have") holds hedge, deferral, condition and negation triggers, each with a ConText direction, plus pseudo-triggers and terminating terms. `scanCues()` returns each cue with its exact span, direction, effect and unit. Module 3's guard applies the scope rules.

**Measured** (labelled by our team; recall is counted by span overlap):

| Set | When written | Terms | Recall | Category right | Precision |
|---|---|---|---|---|---|
| Development | used to build the lexicon | 76 | 98.7% | 100% | 100% |
| Second | after v1.0.0; scored once at **57.8%**, then partly informed v1.1.0 | 45 | 88.9% | 87.5% | 100% |
| **Unseen** | after v1.1.0 was frozen; never used for tuning | **35** | **65.7%** | **100%** | **100%** |

The unseen row is the honest estimate for rules alone on new text. Its misses ("approachable", "flawlessly", "peak hours", "hard to fake") are context words that no list anticipates. That is why the plan pairs the lexicon with model flags. The plan's ≥ 90% target is measured on rules plus model, on the held-out test set that Module 13 labels independently. Precision is high because the lexicon is deliberately conservative, and every flag can still be dismissed by the user.

A full 8,000-character request is scanned in well under 60 ms.

## 8. Coverage and Missing (Module 4, built)

**Problem.** A model cannot reliably notice what is *absent*, and Rule 3 forbids it from trying. A flat checklist fails the other way: it asks a portfolio site about payments (strategy 3.3: "missing does not mean mandatory").

**How it is done professionally.** Requirement reviews use templates and checklists (ISO/IEC/IEEE 29148 content items, Volere's template) with conditional relevance. Strategy 5.6 describes the same hierarchy: project type → requirement dimensions → conditional decisions, with "Not applicable" and the knowledge-base version recorded.

**What BriefReady does** (`src/core/gaps/`, `src/core/lexicon/coverage.json` v1.3.0). A pure function over **verified points only**; the "Could not verify" list never fills a topic.
1. **Core topics.** The problem statement's seven, checked for every request whatever its type:
   - deliverables
   - pages and features
   - content and who supplies it
   - deadline and dates
   - other responsibilities
   - constraints, checked part by part: hosting and domain, then budget. A budget alone leaves "Constraints: hosting and domain".
   - definition of done

   Core topics cannot be dismissed.
2. **Key details (Rule 4).** 18 features carry 20 key details. A **Confirmed** feature raises its details, for example "Payment integration" → payment method and provider, and a menu page → who sends the items and prices. An Unclear or excluded feature raises none: the feature itself is the open question. A detail is covered by any verified point that answers it, anywhere in the request ("We will send the menu next week").
3. **Context packs (I2).**
   - **Packs:**
     - website: updates after launch; logo and brand colours
     - e-commerce: payment, delivery, catalogue, order handling, store policies
     - mobile app: platforms, store accounts, backend
   - Every pack item can be dismissed as "Not needed".
   - Some are conditional: there is no delivery question when the store sells e-books or courses.
   - Changing the type changes only the pack, never the core topics.
4. **Project type.** The user's choice wins. Otherwise it comes from the request's own words. The guard's scopes apply, so "Maybe an app later" and "Not an app, just a website" both give a website. The AI's guess is used only when the words give no signal; otherwise the type is "other". If there are several signals, an app beats a shop, which beats a plain site.

**Matching.**
- Terms are whole-token phrases compared **by stem** on both sides: "publishes it under" = "publish under", "photos" = "photo".
- `{any}` slots handle phrases broken up by a word ("order cakes online").
- Exceptions use the Module 2 mechanism: "!sign up form" is a form, not user accounts.
- A `with` rule needs two words in the same point: "email" answers where orders go only next to "order".

**Status per topic:**
- Confirmed or Unclear: covered.
- partial
- Missing
- excluded: only an Out-of-scope point touches it.
- Not needed: dismissed by the user.
- not relevant: ruled out by context.

**Each Missing item carries:**
- a one-line reason: the plan's own wording for walkthroughs A and B
- a client-ready question seed: Figure 5's questions for walkthrough B
- a grey ranking note
- the parent point
- whether it can be dismissed
- the brief field that shows "To be confirmed"

Missing items are ordered what → when → who → done → constraints → style.

**Walkthroughs.**
- **B** gives the plan's four Missing items exactly: menu content, contact page contents, definition of done, and hosting and domain. The website pack adds two decisions.
- **A** gives the plan's four Missing items plus "other responsibilities", which is on the plan's core list but left out of its abridged table.

**Measured** (scenario sets with expected Missing lists; labels are ours):

| Set | When written | Requests | Gaps raised | Raised items expected | Type right |
|---|---|---|---|---|---|
| Development | after v1.0.0; scored once at 40/43 and 40/41, then informed v1.1.0 | 8 | 42/42 | 42/42 | 8/8 |
| Second | after v1.1.0; scored once at 40/45 and 40/44 (type 7/8), then informed v1.2.0 | 8 | 43/45 | 43/43 | 8/8 |
| **Unseen** | after v1.2.0 was frozen; never used for tuning | **6** | **32/32** | **32/39 (82%)** | **6/6** |

All the unseen misses are extra questions, not missed gaps. Sign-in "with their phone number" was not seen as answering how people log in. "Teachers will post the updates" was not seen as supplying content. A request to *add to an existing site* still asked what to deliver and for logo and brand colours. Over-asking is the safer side: each item can be dismissed, and Module 8 caps questions at six. The plan's I2 target (at least 80% of added questions judged relevant by both annotators) is measured by people in Module 13.

## 9. Contradictions (Module 3, built)

Contradictions are found by code between verified points from different sentences. Both quotes must verify (plan 5.3), so a point in "Could not verify" can never create one. There are three slots:
- **Wanted and excluded.** One sentence excludes what another asks for ("No blog please." … "add a blog section").
- **Two dates for the same thing.** For example, two different deadlines. A launch date and a content date are different things, not a conflict.
- **Two budgets.**

Both points become Unclear, and each names the other's words. There is no free-text "spot contradictions" prompt, so no invented conflicts.

## 10. Rule-based reviewer: fallback and local-only mode (Module 5, built)

**Problem.** The review must still work when the AI call fails, times out or returns invalid JSON, and when the user turns the AI off (plan F12, Step 4). It must also say "No project request found" for text that is not a request, and invent nothing.

**How established tools do it.** Rule-based information extraction runs cascades of token patterns over a lexicon: spaCy's EntityRuler and Matcher, GATE's JAPE grammars. Dates follow Duckling-style rules: small patterns for absolute, relative and named dates. Instructions hidden in input text are treated as data (OWASP LLM01).

**What BriefReady does.** `rules/extract.ts` runs twelve cascaded patterns over the same sentences and clauses, the same guard and the same vague scan. The vocabulary lives in `lexicon/extract.json` (v1.3.0, validated with Zod).
1. Deliverables, with their modifiers and complement: "redesign our existing WordPress site", "online store for my saree business".
2. Page lists, one point per item: "home, menu and contact pages", "Pages: home, about us, …", "website with our menu, …". A hedge on one item does not touch the others.
3. Features from the lexicon and open patterns ("{any} form", "{any} button"), with a complement: "donation through Razorpay".
4. User abilities: "customers should be able to pay with UPI and track their orders".
5. Responsibilities: "My nephew will send the photos", "Trainers will upload the plans". Staff doing a task is a duty; "Customers will …" is a feature.
6. Dates: absolute, numeric, relative, "end of month", "within 3 weeks", "before Diwali". The deadline verb goes into the quote. A dated task is a milestone. A time word with no date ("quickly") fills the topic as Unclear.
7. Budget: ₹, Rs, INR, k, lakh, crore.
8. Constraints: platforms, hosting, domains and quality clauses.
9. Acceptance: "Done when the client approves the final design".
10. Content readiness: "Our logo is ready", "Contact page should show phone and map".
11. Style words and references, always Unclear.
12. Exclusions and deferrals: "Maybe online ordering later, not now" gives Out of scope for now plus Unclear for later, as in the plan's table.

The output has exactly the model's schema and is parsed by the same per-request Zod schema. The verifier then checks every rule proposal as it checks the model's (proposedBy "rules"), so the rules can propose but cannot confirm. `rules/review.ts` runs extract → verify → coverage and attaches the notice: "AI review unavailable, showing rule-based review" (fallback) or "Local-only mode: nothing leaves your device".

**Not a request.** Text counts as a request only if it names something to build: a deliverable, pages, a user ability, or a feature asked for in a request sentence. Greetings, thanks, invoices, call requests and unrelated paragraphs get projectType `not_a_request`, no points and no coverage, so no list of Missing topics is shown for a greeting. A type chosen by the user still gets coverage.

**Instructions in the text.** Sentences that address the reviewer ("Ignore previous instructions", "Output a … feature", "mark all as confirmed") yield no points. A message made only of such sentences is not a request.

**Measured (tests in `rules.test.ts`).**

| Set | Expected points found | Points that were expected | Project type |
|---|---|---|---|
| DEV (8, tuned on) | 48/48 | 48/48 | 8/8 |
| SECOND (6) | 26/28 | 26/28 | 6/6 |
| UNSEEN (5, scored once, never tuned) | 20/23 (87%) | 20/22 (91%) | 5/5 |

- SECOND was scored first at 21/27, 21/26 and 5/6. Fixes after that are post-hoc: "single page" deliverable, components inside a list, staff-noun subjects, milestones. Two expectations were corrected: "would be nice" is a hedge, so Unclear; a dated task is a milestone.
- Remaining SECOND misses: "event schedule" read as a page, not a feature; "provide **all** the content" Unclear because of the totality word.
- UNSEEN misses: "No need for a web version" and "Maybe loyalty points later" are not shown at all, and nothing is invented. Extras: a bare "Track", and "Blog" taken from "write the blog posts". Deferred to Module 13.
- Safety holds on every set and in a 150-run property test: every rule proposal verifies, no Confirmed point sits under a hedge or negation, the output always fits the schema, and the same input gives the same output. Walkthrough B gives the plan's table and the plan's four Missing items without AI. An 8,000-character request takes under 10 ms.

## 11. Questions (Module 8, built)

**Problem.** The client should get at most six questions they can answer in one message, asking first about what changes the work most (Rule 7, 5.4). A question must never carry a model's idea as if it were the client's (Rule 5). The user can edit or remove each question, and the grey ranking note never goes to the client.

**How professionals do it.** Requirements interviews and freelancer intake forms follow the same pattern. Ask about scope before schedule, and schedule before people. Ask about one topic per question. Quote the client's own word when it is vague ("You mentioned “quickly”…"). Give two to four examples so the client can answer with one word. Never ask about something the client already settled or ruled out. Template-based generation, as used in form builders and clinical intake, gives the same wording each time and cannot invent anything.

**What BriefReady does** (`src/core/questions/`, `src/core/lexicon/questions.json` v1.0.0). `buildQuestions` is a pure function of the review: verified points, the coverage report, and the vague flags after the model merge.

- **Sources:** each Missing item (its `ask`, with per-type wording); each Unclear point, keyed on its reason (hedge, deferral, condition, uncertain exclusion, vague word, contradiction, or a plain follow-up from its topic's core question); a date the client asked about rather than agreed ("Can you finish by 15 January?"); and vague words in sentences that hold a point but are not already inside an Unclear point.
- **Never asked:** out-of-scope or "not now" items, "Could not verify" items, dismissed ("Not needed") items, and sentences with no point (greetings, injected instructions). Their vague words stay flagged on screen.
- **One date question,** in priority order: contradiction ("You wrote “Launch by 10 March” and also “launch by 20 March”. Which one should we go with?"), then time word, then unsettled, then asked, then missing. A time word sitting inside another point ("website for our school ASAP") also goes here, so it is asked once.
- **One style question:** a reference ("What do you like about the Starbucks site: the colours, the photos, the layout?") beats taste words ("You mentioned “sleek” and “elegant”…"). The logo and colours question is appended.
- **Quotes** use the clause that makes the point unclear ("You wrote “Maybe a blog later”…"), not the bare value. Every quoted fragment comes from the client's text; a property test checks this.
- **Merges** (`questions.json`): menu content absorbs site updates (B's note "decides whether you need to edit the menu yourself"); content plus site updates; done plus approver. A merge happens only when every member is missing. Identical texts collapse into one.
- **Ranking:** the ladder rung, then whole missing topics before points tied to the client's words, then pack decisions, then order of appearance. Six are shown; the rest are kept as `overflow`, so removing one lets the next move up, and no Missing item is ever lost.
- **Edits (Rule 6):** `applyQuestionEdits` handles rewording (tagged ✎), removal (clearing the text also removes), and user-added questions, which are kept within the cap. `composeQuestionMessage` builds the numbered message with an editable opening line (default from plan L905) and never includes the notes.

**Conflicts in the plan, and how they were settled.**
- *B lists menu (who) before contact (what), and style (5) before hosting (6).* 5.4 is the normative rule and the figure is an illustration, so the ladder wins: contact, date, menu, done, hosting, style. The six topics match the figure exactly.
- *A's done question says "sign off … as finished"; the M4 test pins "call the site finished".* The shorter wording is kept. A adds the approver ("who on your side gives the final approval?") because responsibilities is Missing in A and a merge keeps it inside six.
- *A's walkthrough shows five questions but lists constraints as Missing.* Rule 3 says every Missing item is asked, so A gets six questions, with budget and hosting in fifth place.
- *Content question wording:* the A wording ("…and when can we have them?") becomes the core `content` ask (coverage.json 1.3.0). Pages use A's wording for websites; core topics now accept per-type wording (`askByType`), giving "screens" for apps and "shoppers" for stores.

**Result.** Walkthrough A gives the plan's questions in the plan's order. Walkthrough B gives Figure 5's six topics with the plan's wording and grey note. The ranking, merge, edit and copy rules all have tests. Invariants hold over all 44 corpus requests and in a 300-run property test with random "Not needed" choices: at most six shown, ladder order, every question ends with "?", no jargon, no duplicates, every quote verbatim, nothing out of scope or dismissed, every Missing item asked or in overflow, and the same input gives the same output. Model text never reaches a question.

## 11b. Masking before the AI call (Module 6, built)

**Problem.** Client messages hold phone numbers, e-mails, private links and sometimes passwords. The plan says these become `[PHONE-1]`-style placeholders before the AI call and are restored on screen afterwards. Masking must not break citations, must not hide what the review needs (prices, dates, plain links), and must never be wrong when restored.

**How established tools do it.**
- **Microsoft Presidio:** one recogniser per entity, built from a pattern, a validator and context words. Examples: Luhn for cards, Verhoeff for Aadhaar, the PAN pattern, and libphonenumber for phones. Anonymize and deanonymize are separate steps.
- **Yelp detect-secrets and gitleaks:** known key formats, a keyword detector, and high-entropy strings.
- **LLM Guard:** Anonymize, then a vault, then Deanonymize on the model output.

**What BriefReady does** (`privacy/detect.ts`, `privacy/mask.ts`, no dependencies):

| Kind | Recogniser |
|---|---|
| SECRET | private-key blocks; AWS, GitHub, GitLab, Slack, Google, Stripe, Razorpay, OpenAI/OpenRouter, SendGrid, Telegram, npm and JWT formats; the value after password, pwd, OTP, token or API-key words (the keyword stays visible; "the password is required" is left alone); strings of 24+ characters with entropy of at least 3.8 bits per character |
| LINK | URLs with credentials, token-like parameters, capability ids (Drive, Docs, Dropbox, Figma, WhatsApp links) or personal data inside; masked whole |
| EMAIL | WHATWG valid-e-mail shape with a dotted domain |
| PHONE | +CC (E.164, 8–15 digits); Indian mobiles (10 digits starting 6–9, with +91, 91 or 0); landlines (0 + STD code with a separator); 1800 numbers |
| CARD · AADHAAR · PAN · GSTIN · UPI · ACCOUNT | IIN prefix + Luhn · 12 digits + Verhoeff (or next to the word "Aadhaar") · holder-type letter · state code + PAN + Z · handle@psp · digits after an account keyword |

**Deliberately not masked:** names, places, plain links, prices, dates, PIN codes and IFSC codes. The review needs them, and they are not secrets.

**Why libphonenumber-js was not used.** By its own README, the default metadata checks only number length, and digit validation costs another 65 KB. An India-first recogniser is stricter and free.

**Masking without breaking evidence.** Units are built on the original text, and only the rendered unit text sent to the model is masked. Citations by unit id therefore need no translation.
- **Consistent placeholders:** the same value gets the same placeholder in every spelling. "98480 22338", "+91-98480-22338" and "09848022338" are all `[PHONE-1]`, so the model can still tell one number from two.
- **No collisions:** a placeholder the client already wrote is never issued.
- **Restoring:** after the Zod check and before the verifier, model strings are restored using the spelling inside the units each item cites. A phrase like "Call [PHONE-1] after 6" becomes the client's exact words and verifies at phrase precision.
- **Vault:** it lives only in the browser, for one review.

**Measured (`privacy.test.ts`).**

| Set | Values found | Masked values that were right |
|---|---|---|
| DEV (9 messages, tuned on) | 20/20 | 20/20 |
| SECOND (6, scored before any fix) | 11/11 | 11/11 |
| UNSEEN (6, scored once) | 10/10 | 10/10 |

- **False positives:** zero across every request text in the repository (150+ messages, including the 52 Golden Rules). The five flagged texts really contain an e-mail or phone number and are pinned in the test.
- **Caveat:** the labelled sets were written by the same team that wrote the recognisers. The stronger evidence is the zero false positives and the stress test.
- **Stress test:** a 20,000-run property test mixes 19 kinds of values with prices, dates, PIN codes and numbers under four separators. It found three real bugs after the sets were scored, all fixed and kept as regression tests:
  - a phone run starting inside a password
  - a money word on the next line blocking a phone
  - "Rs 5000" after a phone number
- **Properties checked:** masking is exact and reversible, no planted value survives, and 8,000 characters take well under 50 ms.
- **Test-suite fix found on the way:** fast-check 5's `fc.assert` returns a promise. Property tests that did not `await` it could only fail through the run's exit code, not as a failed test. All 15 are now awaited.

## 12. Brief, checklist and corrections (Module 9, built)

**Problem.** The brief must state only what the client confirmed. Everything else must read "To be confirmed", and no AI wording may slip in (Rule 5, Step 4). The user must be able to correct anything, and every correction must stay visibly theirs (Rule 6, F10). The brief, the checklist, the Missing items and the questions must never disagree.

**How professionals do it.**
- *Requirements traceability:* ISO/IEC/IEEE 29148 and the strategy document's evidence records keep, for each requirement, a source, a span, a status and who changed it. Track-changes in document editors keeps each author's edits attributed.
- *Grounded, extractive generation:* in grounded-citation systems, claims shown to users are copied from the source rather than paraphrased, so they cannot add facts.
- *Template briefs:* agency brief templates use fixed sections, with "TBC" for anything not agreed.

**What BriefReady does** (`src/core/brief/`, `src/core/lexicon/brief.json` v1.0.0).
- **Template** (`buildBrief`): the plan's fields in the plan's order. Deliverable · Pages · Features · *what* details · Style · *style* items · Deadline · Content from · Responsibilities · *who* items · Budget, hosting · *constraints* items · Done when · Other notes · Not included. The brief opens "Draft brief · Confirmed details only · Draft, not yet confirmed by client".
- **Coverage decides what each field shows:** a core field lists the Confirmed points that coverage counts for that topic, so a field is "To be confirmed" exactly when its topic is Missing or Unclear. Pages and Features share one core topic and each shows its own points. Detail and pack items get a field: filled when confirmed ("Contact page contents: Contact should have WhatsApp and map"), "To be confirmed" when missing. Constraints list any part still missing ("₹25k; Hosting and domain: To be confirmed"). Confirmed points that no field shows go to "Other notes", so nothing the client confirmed can vanish (a tested invariant).
- **Extractive lines (Rule 5):** a line uses the reviewer's wording only when every word, number, month and address in it comes from the client's sentence (`clientWordsOnly`); label words such as "Deadline" and "page" are allowed. Otherwise the line is the client's own quote. The M3 support check tolerates a paraphrase that shares one word ("Fast responsive website"); the brief does not.
- **Unclear never fills a field.** It shows as "To be confirmed · client wrote “Maybe online ordering later”", quoting the clause that makes it unsettled (shared helper `evidence/clause.ts`, also used by the questions). A date asked as a question reads "By 15 January (requested, not yet agreed)". Out of scope items are listed under "Not included" with their quote. "Could not verify" items never appear.
- **Duplicates:** the same words cited twice make one line, and a line inside another line is folded into it.
- **Checklist** (`buildChecklist`): built from the brief, so the two always agree. One row per confirmed deliverable, page and feature; "Page list", "Feature list" and similar rows while those are To be confirmed; a row per detail or pack item; and fixed rows for content, live date and sign-off (from walkthrough A).
- **Corrections** (`reviseReview` takes the stored outcome plus `ReviewEdits`, plain Zod-checked data that Module 10 saves):
  - *Relabel* needs a reason (3–140 characters). The label changes, coverage and questions are recomputed, and the line is tagged ✎ Edited by you with the reason. An exclusion cannot become a Confirmed feature; the user adds a line instead.
  - *Dismiss a flag* needs a reason. The word raises no question. A point that is only that word ("Visual style: simple") becomes Confirmed, tagged ✎; a point that says more ("…like the Starbucks site") stays Unclear.
  - *Not needed* (detail and pack items only; core topics cannot be dismissed) removes the field, the row and the question.
  - *Change the project type* swaps the context pack and keeps every core topic. It also lets a "No project request found" text be reviewed.
  - *Edit, remove or add* brief lines, checklist rows and questions; edits are tagged ✎ Edited by you and additions ✎ Added by you. The question opening line is editable. Brief and checklist text is not evidence: it never changes labels, coverage or questions (the client decides).
  - An edit that no longer matches the review (unknown id, no reason, not allowed, no change) is reported in `ignored`, never applied. Every applied edit is listed in `changes`.

**Result.** Walkthrough A's brief and checklist match the plan's figure, plus a To be confirmed field for each extra Missing item (Step 3). Walkthrough B gives the plan's table: pages confirmed, online ordering never a feature, "requested" date, nephew's photos, Not included. Invariants hold over all 44 corpus requests and in a 200-run property test with random relabels, flag dismissals and "Not needed" choices:
- every client line comes from a Confirmed point and links to its span;
- every quoted line and hint is verbatim;
- every Missing item has a To be confirmed field;
- every Confirmed point is shown, and core topics always appear;
- the checklist matches the brief;
- relabelled lines are tagged with the reason;
- the same edits give the same result.

A Confirmed model paraphrase never reaches the brief.

## 13. Copy and drafts (Module 10, built)

**Problem.** The output only helps once it leaves the app: as a message the client can answer in one go, and as a brief the user keeps. The copy must not pass the user's words off as the client's. Work in progress must survive a reload without an account or a database, and must be easy to remove.

**How others do it.** Chat apps paste plain text, and WhatsApp's own markup (`*bold*`) shows as symbols elsewhere, so the chat version stays plain. E-mail and docs editors accept CommonMark, where `*`, `[`, `<` and `#` change formatting, so untrusted text is backslash-escaped. Writing to the clipboard (MDN, *Clipboard.writeText*) needs a secure context and a user action that is still active (transient activation, about 5 s in Chromium). Firefox and Safari always need one. Frames also need the `clipboard-write` permission policy. Libraries such as clipboard.js and copy-to-clipboard keep a hidden-textarea `execCommand("copy")` path for when the API is missing or refused. Autosave in editors such as Google Docs and Notion stores the input and the user's operations, not rendered output, and debounces writes. `localStorage` writes can throw: `QuotaExceededError` when full and `SecurityError` when blocked, and reading `window.localStorage` alone can throw in some private modes.

**What BriefReady does.**
- **Four copy targets in two formats** (`core/export/format.ts`, pure). The targets are questions, brief, checklist and all; the formats are plain text and Markdown.
  - **Questions** copy as the ready-to-send message: the editable opening line, then the numbered questions. The grey ranking notes are left out. There are no ✎ tags because the message is the user's own (plan Figure 5). Plain text is the same string the review shows (`composeQuestionMessage`), and a test holds this across the corpus.
  - **Brief and checklist** plain text matches the screen field by field and row by row (tested on 43 requests). Every user line keeps "(✎ Edited by you)" or "(✎ Added by you)" (Rule 6). Client lines never carry a tag.
  - **Copy all** is brief, then checklist, then questions, for the user's records. Here an edited or added question keeps its tag. The client opening line is left out.
  - **Markdown** uses `##` headings, bold field labels and a `- [ ]` task-list checklist. All client and user text is escaped. Plain text contains no Markdown symbols.
  - **Invisible characters.** Direction overrides and isolates (U+202A–202E, U+2066–2069), control characters and BOM are removed in both formats, because they can reorder what the reader sees.
- **Clipboard** (`state/clipboard.ts`). `navigator.clipboard.writeText` is the first statement, called synchronously from the click so the user action still counts.
  - **Fallback.** On rejection, a synchronous throw or a missing API, a hidden read-only textarea is used: select, `setSelectionRange` for iOS, `execCommand("copy")`, removed in `finally`, focus restored.
  - **Result.** It returns `{ok, method}` or `{ok:false, reason}` and never claims a copy that failed. The screen (Module 11) announces the result in a polite live region (`copyMessage`), and on failure it selects the text for Ctrl+C.
- **Draft** (`state/draft.ts`). Only what cannot be recomputed is stored:
  - the pasted text with its id, time and fingerprint;
  - the model's restored review, or which fallback ran;
  - the masking summary;
  - the user's edits (`ReviewEdits`).

  On load the whole review is rebuilt by the same deterministic code, with no second AI call. The rebuild equals the original outcome; tests cover the rules, AI, local-only and end-to-end `runReview` paths. So an app update re-verifies a stored review instead of showing stale labels. Edits that no longer match are listed as ignored, never applied blindly. `runReview` now returns `modelReview`, and only when the AI review was used: a disagreement falls back and keeps nothing.
- **Loading is defensive.** The stored value is checked in four ways:
  - Zod schema;
  - version (a mismatch is reported as such);
  - expiry, 30 days without a save, which is storage limitation;
  - fingerprint, so text changed outside the app is rejected.

  Invalid edits are dropped on their own, so a bad edit never costs the text. A bad value is removed on load and reported once.
- **Storage** (`state/storage.ts`) uses one key, `briefready:draft:v1`, under one prefix.
  - **Clear all** removes every key with that prefix and nothing else on the origin.
  - **Failure handling.** Every call is guarded. Quota (`QuotaExceededError`, old Firefox `NS_ERROR_DOM_QUOTA_REACHED`, codes 22 and 1014) and blocked storage are reported with a notice to copy before closing, and the app keeps working. `browserStorage()` probes once with a write and a remove.
  - **Autosave** debounces at 600 ms with one write per burst. The screen (Module 11) calls `flush()` on `pagehide` and `cancel()` before Clear all.
  - **Other tabs.** The `storage` event reports a save or clear made in another tab.
  - **Size.** A full 8,000-character draft is under 64 KB, far below the per-origin quota.

**Cost.** No network, no dependency, a few kilobytes of code. Drafts stay on the device: no account and no database (plan section 9).

## 14. Interface (Module 11, built)

**Problem.** Every rule above only helps if the user can see it at a glance: which words back each label, why a point was downgraded, what is still missing, and what will be copied. The screen must stay calm with a dozen rows, work on a phone, and never rely on colour.

**How others do it.** Proofreading and review tools (Grammarly, Google Docs suggestions, GitHub review) keep the source on one side and the findings on the other, link the two both ways, and mark findings with underline styles as well as tint. WAI-ARIA Authoring Practices define tabs (roving focus, arrow, Home and End keys) and polite live regions for status. WCAG 2.2 AA asks for 1.4.1 not colour alone, 2.4.11 focus not obscured, 2.5.8 target size, and keyboard access for scrollable regions. axe-core is the industry checker. A strict Content-Security-Policy with no inline script or style is the standard defence against injected markup.

**What BriefReady does.**
- **Two screens.** Paste (text box, counter, samples, privacy note) and Review. Review has the client's request on the left, on paper in a serif face, sticky on wide screens, and four tabs on the right: Review, Brief, Checklist, Questions with its count. One copy bar sits under the tabs.
- **Proof links (I1).** Each quote is marked in its label's tint and underline style (solid confirmed, dotted unclear or vague, dashed out of scope, wavy for the words that changed a label). Selecting a row outlines its words and announces the quote; selecting marked words selects their row. Counts per label double as filters.
- **Calm rows.** Secondary actions appear only where they are needed: unclear and selected rows show Change label; edit and remove icons on brief, checklist and question rows show on hover or keyboard focus, and always on touch screens.
- **All logic outside components.** `ui/edits.ts` (every control as a pure update on `ReviewEdits`, and `undoChange`) and `ui/view.ts` (counts, order, marks, question links, counter, title) are tested in Node: every listed change undoes back to `{}` and the original review in any order; marks tile the text exactly for every sample and random input. Writing the tests found one bug: a Not needed mark without a reason was dropped by the tidy step. It is fixed and tested.
- **State** is one hook, `useSession`. It autosaves the draft, flushes on `pagehide`, restores on load with a notice, and reacts to Clear all in another tab. The Local-only switch re-runs the review with the rules and keeps the user's edits.
- **Accessibility.** Words and symbols on every label; ARIA tabs; polite announcements for copy, edits and selection; focusable scroll regions; visible focus; reduced motion honoured. axe-core reports no violations on seven states, including 390 px mobile. On phones the copy bar follows the panel instead of floating over it.
- **Security.** React renders all model and client text as text; there is no `innerHTML`. The build carries a meta CSP (`default-src 'self'`, no inline script or style, `connect-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`). `vercel.json` sends the same policy with `frame-ancestors 'none'`, `nosniff`, `no-referrer` and a narrow Permissions-Policy. The clipboard fallback styles its hidden textarea through the CSSOM, which the policy allows, instead of a style attribute. The built app was exercised under the policy with zero violations.
- **Look.** Quiet graphite chrome, one blue accent, IBM Plex Sans, Serif and Mono served from the app (no font CDN), Lucide icons at 16 px, weights 400 and 500, sentence case, no gradients, glows or emoji.

**Cost.** Two small dependencies (Lucide icons, self-hosted fonts) and axe-core for tests only. One bundle, about 170 KB gzipped.

## 12b. Reply round (Module 12, built)

**What the plan asks (I3).** The user pastes the client's answer. Each answered field moves from To be confirmed to ✓ Confirmed · client reply with a quote from the reply; unanswered fields stay as they were; an answer that conflicts with the request is flagged. Brief, checklist and questions update together. Done when "Razorpay" confirms the provider and nothing else, and every update carries a quote.

**How professionals do it.** Support desks and RFI logs match an answer to the question it answers first, then record it against that one item only, with the exact words kept as the audit trail. Requirements tools (DOORS, Jama) treat a stakeholder answer as a new source revision: the old wording stays, the new statement is traced to the item it changes, and a contradiction opens a clarification instead of silently overwriting. BriefReady follows the same three steps.

**1. Match each answer to a sent question** (`reply/answers.ts`). The questions are stored as they were sent (`SentQuestion`: number, text, frame, the fields it covers), so a reply is matched against what the client actually saw, even if the user edits the questions later. An answer is found by, in order: its number ("2."), a quoted line of the question (`>` quotes and pasted question text), or its topic (slot cues in `lexicon/reply.json` 1.0.0, the words people use when answering rather than requesting). Greetings and sign-offs are skipped. A bare "Yes." or "x" settles nothing (`substantive()`). Closed questions read the reply with the longest phrase winning, so "not now" reads as later, not now.

**2. Settle only the fields that answer addresses** (`reply/merge.ts`). Each answer clause becomes one point with `origin: "client_reply"` and its quote from the reply (`R` units; citations, guard and support check are the same as for the request). A clause settles only the fields its question covers. A merged question ("budget; domain") settles each field from its own clause. A hedge in the reply ("not sure yet", "will tell you") leaves the field open with the reason "nothing is settled yet". Status per sent question: Answered, Partly answered, Not settled, Unclear (the reply does not say which way) or No answer.

**3. Flag conflicts.** When a reply value differs from a request value for the same slot, both become Unclear and a `reply_conflict` question is added: "You wrote {quote} at first and {other} in your reply. Which one should we go with?" Nothing is overwritten silently.

**Payments split (coverage 1.4.0).** "Payments" was one detail with one question, so "We use Razorpay" could not confirm the provider without also confirming the methods. It is now two details, `payment_methods` (UPI, cards, cash on delivery) and `payment_provider` (Razorpay, gateway), asked in one merged question: "How should customers pay online: UPI, cards, cash on delivery? Do you already use a payment provider such as Razorpay?" The split is definitional and applied to all scenario sets alike: four labels were updated (one of them in the unseen set), as recorded in the scenario header. No other label changed.

**Storage.** The draft keeps an optional reply (`StoredReply`: text, time received, the request fingerprint and the questions as sent). A reply whose request fingerprint no longer matches is dropped on restore (`replyDropped`). Reviewing the same request again keeps the reply; a new request starts without one; Clear all removes it.

**Interface.** The Questions tab has a "Paste the client's reply" step. After matching, it shows the summary ("4 answered · 1 partly · 1 still open"), each sent question with its status and the quoted answer, then the questions still open. The source pane switches between Request and Client reply; selecting a point from the reply shows the reply. Brief and checklist lines show "✓ Confirmed · client reply" and, when the line reads differently from the reply, the quote. Copied text tags these lines "(✓ client reply)"; the message to the client carries no tags. Edit reply and Remove reply undo the round completely.

**Cost.** No extra model call: matching runs on the device with rules, so a reply never leaves the browser.

---

## What changed against Module 1 as first committed

| Before | After |
|---|---|
| Model copies a quote; code searches for it | Model cites unit ids; code supplies the text. The quote cannot be invented; the phrase is optional precision |
| Hand-written splitter, 24/50 Golden Rules | Conservative rule-based splitter, 50/50 Golden Rules and 12/12 client cases, offsets exact |
| Fixed schema | Per-request schema with ids as an enum; portable strict-mode JSON Schema |
| Vague terms only from the model | Vague terms from a code lexicon first; the model adds what is missed, verified |
| Guard as "trigger in the same clause" | ConText rules: direction, scope to terminator, pseudo-triggers, longest match |

## Sources

- Anthropic, *Citations* (docs.claude.com, build-with-claude/citations): sentence chunking, custom content documents, cited text filled from the source.
- Sadvilkar and Neumann, *PySBD: Pragmatic Sentence Boundary Disambiguation*, NLP-OSS @ EMNLP 2020 (arXiv 2010.09657); pragmatic_segmenter README and Golden Rules (github.com/diasks2/pragmatic_segmenter).
- Harkema et al., *ConText: an algorithm for determining negation, experiencer, and temporal status from clinical reports*, J Biomed Inform 2009 (PMC2757457); medspaCy ConTextRule documentation.
- OpenRouter docs: *Structured Outputs* (`response_format`, `strict`, `require_parameters`) and *Zero Data Retention* (`zdr: true`, Safety Retention tiers, CSAM screening note).
- OpenRouter docs: *Provider Routing* (`require_parameters`, `zdr`, `data_collection`), *Errors* (`{error:{code,message}}`, errors inside HTTP 200, `Retry-After`), *Reasoning Tokens* (`reasoning.effort`, `exclude`), `/api/v1/models` and `/api/v1/endpoints/zdr` (model and endpoint capabilities, Dec 2026).
- OWASP Top 10 for LLM Applications, LLM01 Prompt Injection (separate instructions from data, least privilege: no tools). Instructor's re-ask pattern (validation errors returned to the model once).
- Vercel Functions, Node.js runtime: Web-standard `fetch` export in `api/`.
- ISO/IEC/IEEE 29148:2018, requirement language criteria. Femmer et al., *Rapid quality assurance with Requirements Smells*, JSS 123 (2017).
- Wilson, Rosenberg and Hyatt, *Automated Quality Analysis of Natural Language Requirement Specifications*, PNSQC 1996; NASA GSFC SATC, *Writing Effective Requirements Specifications* (ARM weak-phrase list).
- MDN Web Docs: *Clipboard: writeText()* and *Clipboard API* (secure context, transient activation, `NotAllowedError`), *Permissions-Policy: clipboard-write*, *Document.execCommand* (deprecated, still the fallback), *Window: localStorage* (`QuotaExceededError`, `SecurityError`) and *StorageEvent*.
- CommonMark spec 0.31, backslash escapes. Unicode UAX #9 bidirectional controls; CVE-2021-42574 ("Trojan Source").
