# Review engine: redesign

The review is the product: every point it shows must be traceable to the client's own words, and every label must be decided by checks we can test. This note rebuilds each part of the review from its core problem. For each part it gives the problem, how established tools solve it, what BriefReady does, and what it costs.

Nothing from the Round 1 plan is dropped. The seven rules, the five labels, the guard, Missing computed by code, the six-question cap, masking and the fallback all stay. What changes is *how* they are done: simpler mechanisms that are harder to get wrong.

Status: parts 1–3 are built and tested (Module 1, reworked). Part 7 and the trigger lexicon are built and tested (Module 2). Parts 5, 6 and 9 are built and tested (Module 3). The rest is the design that Modules 4–9 implement.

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

## 4. The AI call (Module 7)

**Problem.** We need one cheap, fast, schema-valid call that never leaks the client's text and degrades gracefully.

**How it is done professionally.** Structured outputs with a JSON Schema in strict mode, validated again on receipt; provider routing that only uses endpoints supporting the requested parameters; zero-data-retention routing for private text.

**What BriefReady does.**
- **One request:** OpenRouter Chat Completions with `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`.
  - The schema is portable: all fields required, `additionalProperties: false`, and no length keywords that some providers reject. Zod enforces the lengths after parsing.
  - `provider.require_parameters: true`, so only endpoints that support structured outputs are used.
  - `zdr: true`, so only zero-data-retention endpoints are used. *Disclosure:* OpenRouter's ZDR still allows in-flight CSAM screening. A self-serve account also allows "Safety Retention" endpoints unless the account is set to "ZDR only". We set the account to ZDR only and state this in the README.
  - Temperature 0.
- **Input:** a fixed system prompt (instructions only), then the masked units inside a clearly delimited data block. No tools.
- **Output:** project type, items (topic, value, label, unit ids, phrase, reason) and vague terms.
- **Failure handling:** an invalid response gets one retry with the validation error. A second failure, a timeout or a rate limit shows "AI review unavailable, showing rule-based review", and part 10 runs.
- **Model choice is measured, not guessed.** Module 13's labelled fixtures score candidate models on the plan's metrics (0 unverified Confirmed, 0 hedged or negated items labelled Confirmed, vague-term recall). We pick the cheapest model that passes. A typical request is under 3k input tokens and about 1k output tokens.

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

## 8. Coverage and Missing (Module 4)

**Problem.** A model cannot reliably notice what is *absent*, and Rule 3 forbids it from trying.

**What BriefReady does.** A pure function over verified points only:
- the fixed core topics: deliverables, pages and features, content and who supplies it, deadline and dates, other responsibilities, constraints, definition of done
- plus the active context pack (website, e-commerce or app, each topic with "Not needed")
- plus a **feature → key details table** (Rule 4). For example, online ordering needs a payment provider, delivery area and order handling; a contact form needs a recipient and fields.

A topic with no Confirmed or Unclear point is Missing. This is the same checklist method professional requirement reviews use: a template, not a judgement call.

## 9. Contradictions (Module 3, built)

Contradictions are found by code between verified points from different sentences. Both quotes must verify (plan 5.3), so a point in "Could not verify" can never create one. There are three slots:
- **Wanted and excluded.** One sentence excludes what another asks for ("No blog please." … "add a blog section").
- **Two dates for the same thing.** For example, two different deadlines. A launch date and a content date are different things, not a conflict.
- **Two budgets.**

Both points become Unclear, and each names the other's words. There is no free-text "spot contradictions" prompt, so no invented conflicts.

## 10. Rule-based reviewer: fallback and local-only mode (Module 5)

The same units, the same guard and the same vague-term scan, with no model:
- **deliverable and page lexicons**, with list expansion ("home, menu and contact pages" gives three pages)
- **date and amount parsers** from part 6
- **responsibility patterns** ("X will send/provide/handle Y")

Its output has the same shape as the model's, so verification, coverage, questions and brief run unchanged. Text that is not a request (no deliverable, no request verb, no project noun) gets "No project request found".

## 11. Questions (Module 8)

Questions come from templates, with no model. Each Missing topic, Unclear reason and vague term maps to a question template with options from the context pack. The plan's ladder ranks them: what → when → who → done → constraints → style, with ties kept in order of appearance. Related gaps merge, and the list is capped at six. Templates cannot hallucinate, cost nothing, and give the same output for the same input. Suggestions appear only here (Rule 5).

## 12. Brief, masking and reply round (Modules 6, 9, 12)

- **Brief:** a template filled only from Confirmed points. Everything else reads "To be confirmed". It opens "Draft, not yet confirmed by client". User edits are tagged ✎.
- **Masking:** e-mails, Indian and international phone numbers, URLs with tokens, and key-like strings are replaced in the *rendered unit text*, as ⟨EMAIL_1⟩ and so on. Units are built on the original, so a citation by id needs no unmasking. The phrase check runs against the masked unit text and maps back through the masking offsets.
- **Reply round:** the client's reply becomes a new source with `R` units. It goes through the same citation, guard and support path. "Razorpay" confirms the provider slot only. A conflicting value is flagged through the slot comparison in part 9.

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
- ISO/IEC/IEEE 29148:2018, requirement language criteria. Femmer et al., *Rapid quality assurance with Requirements Smells*, JSS 123 (2017).
- Wilson, Rosenberg and Hyatt, *Automated Quality Analysis of Natural Language Requirement Specifications*, PNSQC 1996; NASA GSFC SATC, *Writing Effective Requirements Specifications* (ARM weak-phrase list).
