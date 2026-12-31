/**
 * Module 10: browser draft (F11), Clear all, and the clipboard helper.
 * Vitest runs in Node: storage, timers, clipboard and document are in-memory fakes.
 */
import * as fc from "fast-check";
import { outcomeFromModel, outcomeFromRules, type ReviewOutcome } from "../../core/ai/assemble";
import { reviseReview, type ReviewEdits } from "../../core/brief/revise";
import type { ModelReview } from "../../core/contracts";
import { formatAll } from "../../core/export/format";
import { createSource } from "../../core/intake/intake";
import { reviewWithRules } from "../../core/rules/review";
import { analyseSource, type SourceAnalysis } from "../../core/verify/verify";
import { copyMessage, copyText, fallbackCopy, type ClipboardEnv, type FallbackDocument, type FallbackElement } from "../clipboard";
import { DRAFT_TTL_DAYS, DRAFT_VERSION, makeDraft, parseDraft, rebuildDraft, serializeDraft, withEdits, type Draft } from "../draft";
import { createAutosave, createDraftStore, DRAFT_KEY, DRAFT_NOTICES, loadNotice, onDraftChangedElsewhere, STORAGE_PREFIX, type KeyValueStorage, type Timers } from "../storage";

const BAKERY =
  "Hi! We need a simple website for our bakery in Vizag — home, menu and contact pages. Maybe online ordering later, not now. No need for a blog. My nephew will send the photos. Can you finish by 15 January? It should look clean and modern, like the Starbucks site.";
const NOW = new Date("2026-12-31T10:00:00.000Z");

/** An in-memory Web Storage. `fail` makes the next writes throw a given error. */
function memoryStorage(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  let fail: unknown = null;
  const s: KeyValueStorage & { map: Map<string, string>; failWith(e: unknown): void } = {
    map: m,
    failWith: (e) => {
      fail = e;
    },
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      if (fail) throw fail;
      m.set(k, String(v));
    },
    removeItem: (k) => {
      m.delete(k);
    },
  };
  return s;
}

function source(text = BAKERY) {
  const r = createSource(text, { now: NOW });
  if (!r.ok) throw new Error("bad source");
  return r.source;
}

function rulesRun(text = BAKERY): { a: SourceAnalysis; o: ReviewOutcome; src: ReturnType<typeof source> } {
  const src = source(text);
  const a = analyseSource(src);
  return { a, src, o: outcomeFromRules(a, reviewWithRules(a, { reason: "ai_failed" }), "unavailable") };
}

function aiRun() {
  const src = source();
  const a = analyseSource(src);
  const unit = (w: string) => a.units.find((u) => u.text.toLowerCase().includes(w))?.id ?? "S1";
  const review: ModelReview = {
    projectType: "website",
    items: [
      { topic: "deliverable", value: "Website for our bakery in Vizag", label: "confirmed", units: [unit("website")], phrase: "website for our bakery in Vizag", reason: "" },
      { topic: "page", value: "Menu page", label: "confirmed", units: [unit("menu")], phrase: "menu", reason: "" },
      { topic: "date", value: "By 15 January", label: "confirmed", units: [unit("15 january")], phrase: "finish by 15 January", reason: "" },
    ],
    vagueTerms: [{ term: "simple", category: "subjective", unit: unit("simple") }],
  };
  const o = outcomeFromModel(a, review, reviewWithRules(a, { reason: "ai_failed" }), "deepseek/deepseek-v4.1-flash");
  return { a, o, src, review };
}

const EDITS: ReviewEdits = {
  brief: { lines: { "pages:p4": "Menu with prices" }, added: [{ id: "u1", fieldId: "constraints", text: "Budget about ₹20,000" }] },
  checklist: { added: [{ id: "c1", text: "Google Business profile" }] },
  opening: "Hello! Quick questions before I quote:",
};

function draftOf(edits: ReviewEdits = EDITS, run = rulesRun()): Draft {
  return makeDraft({ source: run.src, outcome: run.o, modelReview: null, masking: null, edits, now: NOW });
}

/* ------------------------------------------------------------------ the draft */

describe("draft: only what cannot be recomputed is stored", () => {
  it("stores the text, its fingerprint, which review ran, what was hidden, and the edits; nothing else", () => {
    const d = draftOf();
    expect(Object.keys(d).sort()).toEqual(["app", "edits", "masking", "review", "savedAt", "source", "version"]);
    expect(d.source).toEqual({ id: d.source.id, text: BAKERY, createdAt: NOW.toISOString(), fingerprint: source().fingerprint });
    expect(d.review).toEqual({ mode: "rules", fallback: "unavailable" });
    const json = serializeDraft(d);
    // No derived data: no labels, quotes, questions or brief lines are stored.
    expect(json).not.toMatch(/"label"|"evidence"|"questions":\[|"fields"|"coverage"/u);
  });

  it("rules review: saved, loaded and rebuilt gives the identical review, edits included", () => {
    const run = rulesRun();
    const store = createDraftStore(memoryStorage());
    expect(store.save(draftOf(EDITS, run))).toMatchObject({ ok: true });
    const loaded = store.load(NOW);
    expect(loaded.status).toBe("restored");
    if (loaded.status !== "restored") return;
    const rebuilt = rebuildDraft(loaded.draft);
    const original = reviseReview({ analysis: run.a, outcome: run.o }, EDITS);
    expect(rebuilt.outcome).toEqual(run.o);
    expect(rebuilt.revised).toEqual(original);
    expect(formatAll(rebuilt.revised, "text")).toContain("Menu with prices (✎ Edited by you)");
    expect(rebuilt.revised.opening).toBe("Hello! Quick questions before I quote:");
  });

  it("AI review: the model's answer is stored, re-verified on load, never fetched again", () => {
    const run = aiRun();
    const d = makeDraft({ source: run.src, outcome: run.o, modelReview: run.review, masking: { summary: "1 phone number hidden from the AI", count: 1 }, now: NOW });
    const back = parseDraft(serializeDraft(d), NOW);
    expect(back?.ok).toBe(true);
    if (!back?.ok) return;
    const rebuilt = rebuildDraft(back.draft);
    expect(rebuilt.outcome).toEqual(run.o);
    expect(rebuilt.outcome.mode).toBe("ai");
    expect(rebuilt.masking).toEqual({ summary: "1 phone number hidden from the AI", count: 1 });
  });

  it("an AI outcome without its model review cannot be saved (it could not be rebuilt honestly)", () => {
    const run = aiRun();
    expect(() => makeDraft({ source: run.src, outcome: run.o, modelReview: null, masking: null })).toThrow();
  });

  it("local-only mode is remembered as local-only", () => {
    const src = source();
    const a = analyseSource(src);
    const o = outcomeFromRules(a, reviewWithRules(a, { reason: "local_only" }), "local_only");
    const d = makeDraft({ source: src, outcome: o, modelReview: null, masking: null, now: NOW });
    const back = parseDraft(serializeDraft(d), NOW);
    expect(back?.ok && rebuildDraft(back.draft).outcome).toEqual(o);
  });

  it("the user's project type is kept and applied on rebuild", () => {
    const d = draftOf({ userType: "ecommerce" });
    const back = parseDraft(serializeDraft(d), NOW);
    expect(back?.ok && rebuildDraft(back.draft).revised.coverage?.projectType).toMatchObject({ type: "ecommerce", source: "user" });
  });

  it("withEdits replaces the edits and the save time, nothing else", () => {
    const d = draftOf({});
    const later = new Date(NOW.getTime() + 60_000);
    const e = withEdits(d, { opening: "Hi!" }, later);
    expect(e).toEqual({ ...d, edits: { opening: "Hi!" }, savedAt: later.toISOString() });
  });

  it("rebuilding is deterministic", () => {
    const d = draftOf();
    expect(rebuildDraft(d)).toEqual(rebuildDraft(d));
  });

  it("a full-length request fits comfortably in browser storage", () => {
    const text = `Website for our clinic with booking. ${"Please add a page about our doctors and timings. ".repeat(160)}`.slice(0, 8000);
    const d = draftOf({}, rulesRun(text));
    expect(serializeDraft(d).length * 2).toBeLessThan(64 * 1024); // well under the ~5 MB per-origin quota
  });
});

describe("draft: a stored value is untrusted", () => {
  const raw = () => serializeDraft(draftOf());

  it("nothing saved", () => {
    expect(parseDraft(null, NOW)).toBeNull();
  });

  it("unreadable JSON or a wrong shape is corrupt", () => {
    expect(parseDraft("{not json", NOW)).toEqual({ ok: false, problem: "corrupt" });
    expect(parseDraft(JSON.stringify({ hello: 1 }), NOW)).toEqual({ ok: false, problem: "corrupt" });
    const bad = JSON.parse(raw()) as Record<string, unknown>;
    bad.review = { mode: "ai", model: "m", review: { projectType: "website", items: [{ topic: "nope" }], vagueTerms: [] } };
    expect(parseDraft(JSON.stringify(bad), NOW)).toEqual({ ok: false, problem: "corrupt" });
  });

  it("another version is reported as such", () => {
    const v2 = { ...(JSON.parse(raw()) as object), version: DRAFT_VERSION + 1 };
    expect(parseDraft(JSON.stringify(v2), NOW)).toEqual({ ok: false, problem: "version" });
  });

  it(`a draft not saved for ${DRAFT_TTL_DAYS} days has expired`, () => {
    const day = 86_400_000;
    expect(parseDraft(raw(), new Date(NOW.getTime() + (DRAFT_TTL_DAYS - 1) * day))?.ok).toBe(true);
    expect(parseDraft(raw(), new Date(NOW.getTime() + (DRAFT_TTL_DAYS + 1) * day))).toEqual({ ok: false, problem: "expired" });
  });

  it("text changed outside the app fails the fingerprint", () => {
    const t = JSON.parse(raw()) as { source: { text: string } };
    t.source.text = t.source.text.replace("15 January", "15 February");
    expect(parseDraft(JSON.stringify(t), NOW)).toEqual({ ok: false, problem: "tampered" });
  });

  it("bad edits are dropped on their own; the text and review are kept", () => {
    const t = JSON.parse(raw()) as { edits: unknown };
    t.edits = { relabels: { p1: { label: "confirmed-ish", reason: 3 } } };
    const r = parseDraft(JSON.stringify(t), NOW);
    expect(r).toMatchObject({ ok: true, editsDropped: true });
    expect(r?.ok && r.draft.edits).toEqual({});
  });

  it("edits that no longer match the review are listed, never applied blindly", () => {
    const d = draftOf({ brief: { lines: { "pages:p99": "Gallery" } } });
    const r = rebuildDraft(d).revised;
    expect(r.ignored).toContainEqual(expect.objectContaining({ id: "pages:p99", why: "not_found" }));
    expect(formatAll(r, "text")).not.toContain("Gallery");
  });

  it("property: any string loads without throwing", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json()), (s) => {
        expect(() => parseDraft(s, NOW)).not.toThrow();
      }),
    );
  });
});

/* ------------------------------------------------------------------ storage */

describe("storage: on this device only, with Clear all", () => {
  it("save, load, Clear all", () => {
    const mem = memoryStorage({ "other-app": "keep me" });
    const store = createDraftStore(mem);
    store.save(draftOf());
    mem.map.set(`${STORAGE_PREFIX}future-setting`, "x");
    expect(store.load(NOW).status).toBe("restored");
    expect(store.clearAll()).toBe(2);
    expect([...mem.map.keys()]).toEqual(["other-app"]);
    expect(store.load(NOW)).toEqual({ status: "none" });
  });

  it("a bad stored value is removed on load and reported once", () => {
    const mem = memoryStorage({ [DRAFT_KEY]: "{oops" });
    const store = createDraftStore(mem);
    const first = store.load(NOW);
    expect(first).toEqual({ status: "discarded", problem: "corrupt" });
    expect(loadNotice(first)).toBe(DRAFT_NOTICES.discarded);
    expect(mem.map.has(DRAFT_KEY)).toBe(false);
    expect(store.load(NOW)).toEqual({ status: "none" });
  });

  it("storage full: reported, nothing thrown", () => {
    const mem = memoryStorage();
    mem.failWith(new DOMException("full", "QuotaExceededError"));
    expect(createDraftStore(mem).save(draftOf())).toEqual({ ok: false, reason: "quota" });
    mem.failWith(Object.assign(new Error("ff"), { name: "NS_ERROR_DOM_QUOTA_REACHED" }));
    expect(createDraftStore(mem).save(draftOf())).toEqual({ ok: false, reason: "quota" });
    mem.failWith(new DOMException("denied", "SecurityError"));
    expect(createDraftStore(mem).save(draftOf())).toEqual({ ok: false, reason: "unavailable" });
  });

  it("no storage (blocked or private mode): the app works, nothing is saved", () => {
    const store = createDraftStore(null);
    expect(store.available).toBe(false);
    expect(store.load(NOW)).toEqual({ status: "none" });
    expect(store.save(draftOf())).toEqual({ ok: false, reason: "unavailable" });
    expect(store.clearAll()).toBe(0);
  });

  it("a storage that throws on read is reported, not fatal", () => {
    const mem = memoryStorage();
    mem.getItem = () => {
      throw new DOMException("denied", "SecurityError");
    };
    const r = createDraftStore(mem).load(NOW);
    expect(r).toEqual({ status: "discarded", problem: "unavailable" });
    expect(loadNotice(r)).toBe(DRAFT_NOTICES.unavailable);
  });

  it("notices", () => {
    expect(loadNotice({ status: "none" })).toBeNull();
    expect(loadNotice({ status: "restored", draft: draftOf(), editsDropped: false })).toBe(DRAFT_NOTICES.restored);
    expect(loadNotice({ status: "restored", draft: draftOf(), editsDropped: true })).toBe(DRAFT_NOTICES.editsDropped);
    expect(loadNotice({ status: "discarded", problem: "expired" })).toBe(DRAFT_NOTICES.expired);
    expect(DRAFT_NOTICES.cleared).toBe("Everything was cleared from this device.");
  });

  it("another tab saving or clearing is noticed", () => {
    const target = new EventTarget() as unknown as Window;
    const seen: string[] = [];
    const off = onDraftChangedElsewhere(target, (c) => seen.push(c));
    const fire = (key: string | null, newValue: string | null) => target.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));
    fire(DRAFT_KEY, "{}");
    fire(DRAFT_KEY, null);
    fire(null, null);
    fire("other-app", "x");
    off();
    fire(DRAFT_KEY, null);
    expect(seen).toEqual(["saved", "cleared", "cleared"]);
  });
});

describe("autosave: one write per burst of edits", () => {
  function fakeTimers() {
    let next = 1;
    const pending = new Map<number, () => void>();
    const timers: Timers = {
      setTimeout: (fn) => {
        pending.set(next, fn);
        return next++;
      },
      clearTimeout: (id) => {
        pending.delete(id as number);
      },
    };
    const runAll = () => {
      for (const [id, fn] of [...pending]) {
        pending.delete(id);
        fn();
      }
    };
    return { timers, runAll, count: () => pending.size };
  }

  it("collapses repeated saves, flushes on demand, cancels on Clear all", () => {
    const mem = memoryStorage();
    const store = createDraftStore(mem);
    let writes = 0;
    const save = store.save.bind(store);
    const counted = { ...store, save: (d: Draft) => (writes++, save(d)) };
    const results: unknown[] = [];
    const t = fakeTimers();
    const auto = createAutosave(counted, (r) => results.push(r), 600, t.timers);

    const d = draftOf({});
    auto.schedule(withEdits(d, { opening: "a" }, NOW));
    auto.schedule(withEdits(d, { opening: "ab" }, NOW));
    auto.schedule(withEdits(d, { opening: "abc" }, NOW));
    expect(t.count()).toBe(1);
    t.runAll();
    expect(writes).toBe(1);
    expect(results).toEqual([{ ok: true, bytes: expect.any(Number) }]);
    const loaded = store.load(NOW);
    expect(loaded.status === "restored" && loaded.draft.edits.opening).toBe("abc");

    auto.schedule(withEdits(d, { opening: "x" }, NOW));
    expect(auto.flush()).toMatchObject({ ok: true });
    expect(auto.flush()).toBeNull();
    expect(writes).toBe(2);

    auto.schedule(withEdits(d, { opening: "y" }, NOW));
    auto.cancel();
    t.runAll();
    expect(writes).toBe(2);
  });
});

/* ------------------------------------------------------------------ clipboard */

function fakeDocument(copyWorks = true) {
  const log: string[] = [];
  let attached: (FallbackElement & { attrs: Record<string, string> }) | null = null;
  const focusTarget = { focus: () => log.push("focus restored") };
  const doc: FallbackDocument = {
    activeElement: focusTarget,
    body: {
      appendChild: (el) => {
        attached = el as typeof attached;
        log.push("append");
      },
    },
    createElement: () => {
      const el = {
        value: "",
        readOnly: false,
        style: { cssText: "" },
        attrs: {} as Record<string, string>,
        setAttribute(n: string, v: string) {
          this.attrs[n] = v;
        },
        select: () => log.push("select"),
        setSelectionRange: (a: number, b: number) => log.push(`range ${a}-${b}`),
        remove: () => log.push("remove"),
      };
      return el;
    },
    execCommand: () => {
      log.push(`copy "${attached?.value ?? ""}"`);
      return copyWorks;
    },
  };
  return { doc, log, el: () => attached };
}

describe("clipboard: Clipboard API with a fallback", () => {
  it("writes with the Clipboard API, called synchronously so the click still counts", async () => {
    const calls: string[] = [];
    const env: ClipboardEnv = { clipboard: { writeText: (t) => (calls.push(t), Promise.resolve()) } };
    const p = copyText("hello", env);
    expect(calls).toEqual(["hello"]); // before any await
    expect(await p).toEqual({ ok: true, method: "clipboard" });
  });

  it("refused (no permission, unfocused, frame): falls back to the hidden textarea", async () => {
    const f = fakeDocument();
    const env: ClipboardEnv = { clipboard: { writeText: () => Promise.reject(new DOMException("no", "NotAllowedError")) }, document: f.doc };
    expect(await copyText("line 1\nline 2", env)).toEqual({ ok: true, method: "fallback" });
    expect(f.log).toEqual(["append", "select", "range 0-13", 'copy "line 1\nline 2"', "remove", "focus restored"]);
    expect(f.el()?.readOnly).toBe(true);
    expect(f.el()?.attrs["aria-hidden"]).toBe("true");
    expect(f.el()?.attrs.style).toBeUndefined(); // no style attribute: a strict CSP would block it
    expect(f.el()?.style.cssText).toContain("left:-9999px");
  });

  it("no Clipboard API (plain http, old browser): fallback", async () => {
    const f = fakeDocument();
    expect(await copyText("x", { document: f.doc })).toEqual({ ok: true, method: "fallback" });
  });

  it("writeText throwing synchronously still falls back", async () => {
    const f = fakeDocument();
    const env: ClipboardEnv = {
      clipboard: {
        writeText: () => {
          throw new TypeError("Illegal invocation");
        },
      },
      document: f.doc,
    };
    expect(await copyText("x", env)).toEqual({ ok: true, method: "fallback" });
  });

  it("both refused: says so, never claims a copy", async () => {
    const f = fakeDocument(false);
    expect(await copyText("x", { clipboard: { writeText: () => Promise.reject(new Error("no")) }, document: f.doc })).toEqual({ ok: false, reason: "blocked" });
    expect(f.log).toContain("remove");
    expect(await copyText("x", {})).toEqual({ ok: false, reason: "unsupported" });
    expect(fallbackCopy("x", { ...f.doc, body: null })).toBe(false);
  });

  it("execCommand throwing is a failed copy, and the textarea is still removed", () => {
    const f = fakeDocument();
    const doc = {
      ...f.doc,
      execCommand: () => {
        throw new Error("boom");
      },
    };
    expect(fallbackCopy("x", doc)).toBe(false);
    expect(f.log).toContain("remove");
  });

  it("announcements", () => {
    expect(copyMessage("Questions", { ok: true, method: "clipboard" })).toBe("Questions copied");
    expect(copyMessage("Brief", { ok: false, reason: "blocked" })).toMatch(/^Could not copy\. The text is selected/u);
    expect(copyMessage("Brief", { ok: false, reason: "unsupported" })).toMatch(/^Copy is not available here/u);
  });
});
