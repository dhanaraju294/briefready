import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PROJECT_TYPES, type ModelItem, type ProjectType } from "../contracts";
import type { Topic } from "../model";
import { computeCoverage, detectProjectType, type CoveragePoint, type CoverageReport } from "../gaps/coverage";
import { COVERAGE_KNOWLEDGE_RAW, compileKnowledge, coverageKnowledge, RANKS, TermSet } from "../gaps/knowledge";
import { analyseSource, verifyItems, type SourceAnalysis } from "../verify/verify";
import { BAKERY, PS_EXAMPLE } from "./fixtures";

/* ------------------------------------------------------------------ helpers */

const analyse = (text: string): SourceAnalysis => analyseSource({ id: "src", text, kind: "request" });

function cite(a: SourceAnalysis, topic: Topic, value: string, phrase: string, label: "confirmed" | "unclear" = "confirmed"): ModelItem {
  const at = a.source.text.indexOf(phrase);
  if (at < 0) throw new Error(`not in text: ${phrase}`);
  const unit = a.units.find((u) => at >= u.start && at < u.end);
  return { topic, value, label, units: [unit?.id ?? "S1"], phrase, reason: "" };
}

/** Full pipeline: verify the proposed items, then compute coverage. */
function review(text: string, items: (a: SourceAnalysis) => ModelItem[], extra: { userType?: ProjectType; modelType?: ProjectType; dismissed?: string[] } = {}) {
  const a = analyse(text);
  const v = verifyItems(a, items(a), "ai");
  return { a, v, c: computeCoverage({ points: v.points, analysis: a, ...extra }) };
}

let n = 0;
const pt = (topic: Topic, value: string, label: CoveragePoint["label"] = "confirmed"): CoveragePoint => ({ id: `t${++n}`, topic, value, label });

const missingIds = (c: CoverageReport) => c.missing.map((m) => m.id);
const status = (c: CoverageReport, id: string) => c.entries.find((e) => e.id === id)?.status;

/* ------------------------------------------------------------------ knowledge base */

describe("knowledge base (coverage.json)", () => {
  const kb = coverageKnowledge();

  it("loads, validates and records its version", () => {
    expect(kb.version).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(kb.core.map((c) => c.id)).toEqual(["deliverables", "pages_features", "content", "dates", "responsibilities", "constraints", "definition_of_done"]);
  });

  it("has the problem statement's seven core topics, with constraints split into hosting and budget", () => {
    expect(kb.core).toHaveLength(7);
    expect(kb.core.find((c) => c.id === "constraints")?.parts.map((p) => p.id)).toEqual(["hosting", "budget"]);
  });

  it("every feature detail and pack item is a question with a reason", () => {
    const all = [...kb.features.flatMap((f) => f.details), ...Object.values(kb.packs).flatMap((p) => p.items)];
    expect(all.length).toBeGreaterThan(20);
    for (const d of all) {
      expect(d.ask.endsWith("?")).toBe(true);
      expect(d.why.length).toBeGreaterThan(10);
      expect(RANKS).toContain(d.rank);
    }
  });

  it("the packs hold the decisions the plan names (payment provider for a shop, store account for an app)", () => {
    expect(kb.packs.ecommerce.items.map((d) => d.id)).toEqual(expect.arrayContaining(["payment_methods", "payment_provider"]));
    expect(kb.packs.mobile_app.items.map((d) => d.id)).toContain("store_accounts");
    // Six at most: payment methods and provider are two decisions but one question (merge "payments").
    for (const p of Object.values(kb.packs)) expect(p.items.length).toBeLessThanOrEqual(6);
  });

  it("rejects duplicate ids and unknown references", () => {
    const raw = structuredClone(COVERAGE_KNOWLEDGE_RAW) as { features: { details: unknown[] }[]; packs: { website: { items: unknown[] } } };
    const dup = structuredClone(raw);
    dup.features[1]?.details.push((raw.features[0]?.details[0] as object) ?? {});
    expect(() => compileKnowledge(dup)).toThrow(/duplicate id/u);
    const bad = structuredClone(raw);
    bad.packs.website.items.push({ ref: "no_such_item" });
    expect(() => compileKnowledge(bad)).toThrow(/unknown ref/u);
  });

  it("terms match whole words by stem: plurals and verb forms, never inside other words", () => {
    const t = new TermSet(["photo", "menu item", "e commerce", "publish under", "category"]);
    expect(t.test("My nephew will send the Photos.")).toBe(true);
    expect(t.test("all menu items")).toBe(true);
    expect(t.test("an e-commerce site")).toBe(true);
    expect(t.test("It is published under our name")).toBe(true);
    expect(t.test("three categories")).toBe(true);
    expect(t.test("photography studio")).toBe(false);
    expect(t.test("menu, items")).toBe(false);
  });

  it("'ordering' is not a feature trigger on its own, so 'when their order ships' raises no shop questions", () => {
    const c = computeCoverage({ points: [pt("feature", "Push notifications when an order ships")], userType: "mobile_app" });
    expect(c.entries.some((e) => e.id === "payment_provider")).toBe(false);
  });
});

/* ------------------------------------------------------------------ walkthroughs */

describe("Walkthrough A (plan 4.5): 'Build a modern website quickly.'", () => {
  const { c } = review(PS_EXAMPLE, (a) => [
    cite(a, "deliverable", "A website", "website"),
    cite(a, "style", "Visual style", "modern", "unclear"),
    cite(a, "date", "Timeline", "quickly", "unclear"),
  ]);

  it("Missing: pages and features, content, definition of done, constraints (plus other responsibilities from the core list)", () => {
    const core = c.missing.filter((m) => m.kind === "core").map((m) => m.id);
    expect(core.sort()).toEqual(["constraints", "content", "definition_of_done", "pages_features", "responsibilities"]);
  });

  it("the reasons are the plan's", () => {
    const why = Object.fromEntries(c.missing.map((m) => [m.id, m.why]));
    expect(why.pages_features).toBe("Not mentioned. Decides scope and price.");
    expect(why.content).toBe("Text, images and logo not mentioned.");
    expect(why.definition_of_done).toBe("No way yet to agree the work is finished.");
    expect(why.constraints).toBe("Budget, hosting and domain not mentioned.");
  });

  it("the deliverable is covered (Confirmed) and the timeline is covered (Unclear 'quickly'), so neither is Missing", () => {
    expect(status(c, "deliverables")).toBe("confirmed");
    expect(status(c, "dates")).toBe("unclear");
  });

  it("core topics cannot be dismissed; the type is a website, from the word 'website'", () => {
    expect(c.missing.filter((m) => m.kind === "core").every((m) => !m.dismissible)).toBe(true);
    expect(c.projectType).toMatchObject({ type: "website", source: "rules" });
    expect(c.projectType.evidence[0]?.text).toBe("website");
  });
});

describe("Walkthrough B (plan 4.6): the bakery", () => {
  const { c, v } = review(BAKERY, (a) => [
    cite(a, "deliverable", "Website for a bakery", "website for our bakery"),
    cite(a, "page", "Pages: Home, Menu, Contact", "home, menu and contact pages"),
    cite(a, "responsibility", "Photos supplied by client's nephew", "My nephew will send the photos"),
    cite(a, "date", "Requested date: 15 January", "finish by 15 January"),
    cite(a, "exclusion", "Blog", "No need for a blog"),
    cite(a, "exclusion", "Online ordering, for now", "not now"),
    cite(a, "feature", "Online ordering in future", "Maybe online ordering later", "unclear"),
    cite(a, "style", "Visual style", "clean and modern, like the Starbucks site", "unclear"),
  ]);

  it("the plan's four Missing items: menu content, contact page contents, definition of done, hosting and domain", () => {
    const planned = c.missing.filter((m) => m.kind !== "pack").map((m) => m.id);
    expect(planned.sort()).toEqual(["constraints", "contact_contents", "definition_of_done", "menu_content"]);
    expect(c.missing.find((m) => m.id === "constraints")?.parts.map((p) => p.label)).toContain("Hosting and domain");
  });

  it("the asks are the plan's client questions (Figure 5)", () => {
    const ask = Object.fromEntries(c.missing.map((m) => [m.id, m.ask]));
    expect(ask.menu_content).toBe("Who will send the menu items and prices, and how often do they change?");
    expect(ask.contact_contents).toBe("What should the Contact page show: phone, WhatsApp, map, opening hours, a message form?");
    expect(ask.definition_of_done).toBe("What should we check together before you call the site finished?");
    expect(c.missing.find((m) => m.id === "constraints")?.parts.find((p) => p.id === "hosting")?.ask).toBe(
      "Do you already have a domain name and hosting, or should we arrange them?",
    );
    expect(c.missing.find((m) => m.id === "menu_content")?.note).toBe("decides whether you need to edit the menu yourself");
  });

  it("Rule 4: the details hang off the Confirmed pages point", () => {
    const pages = v.points.find((p) => p.value.startsWith("Pages"));
    expect(c.missing.find((m) => m.id === "menu_content")?.parentPointIds).toEqual([pages?.id]);
  });

  it("covered: deliverable, pages, content (the nephew's photos), date, responsibilities", () => {
    for (const id of ["deliverables", "pages_features", "content", "dates", "responsibilities"]) expect(status(c, id), id).toBe("confirmed");
  });

  it("online ordering is unclear and postponed: no payment or delivery questions, and not an e-commerce request", () => {
    expect(c.entries.some((e) => e.id === "payment_provider" || e.id === "delivery")).toBe(false);
    expect(c.projectType.type).toBe("website");
    expect(c.projectType.ignored.map((s) => s.text)).toContain("online ordering");
  });

  it("the website pack adds its decisions, dismissible", () => {
    const pack = c.missing.filter((m) => m.kind === "pack");
    expect(pack.map((m) => m.id).sort()).toEqual(["brand_assets", "site_updates"]);
    expect(pack.every((m) => m.dismissible && m.pack === "website")).toBe(true);
  });
});

/* ------------------------------------------------------------------ Rule 3 and Rule 4 */

describe("Rule 3: Missing is computed from verified points only", () => {
  it("an unverified point never fills a topic", () => {
    const a = analyse("We need a website for our salon.");
    const v = verifyItems(a, [{ topic: "date", value: "Deadline: 1 March", label: "confirmed", units: ["S7"], phrase: "by 1 March", reason: "" }], "ai");
    expect(v.couldNotVerify).toHaveLength(1);
    expect(missingIds(computeCoverage({ points: v.points, analysis: a }))).toContain("dates");
  });

  it("with no points at all, every core topic is Missing", () => {
    const c = computeCoverage({ points: [] });
    expect(c.missing.filter((m) => m.kind === "core").map((m) => m.id)).toHaveLength(7);
    expect(c.projectType).toMatchObject({ type: "other", source: "default" });
    expect(c.missing.find((m) => m.id === "definition_of_done")?.ask).toContain("the work finished");
  });

  it("a topic touched only by an exclusion is 'excluded', not Missing", () => {
    const c = computeCoverage({ points: [pt("date", "No fixed deadline", "out_of_scope")] });
    expect(status(c, "dates")).toBe("excluded");
    expect(missingIds(c)).not.toContain("dates");
  });
});

describe("Rule 4: a confirmed feature does not confirm its details", () => {
  it("'Payment integration' Confirmed → the payment provider stays Missing; both appear", () => {
    const { c, v } = review("We need payment integration on the website.", (a) => [cite(a, "feature", "Payment integration", "payment integration")]);
    expect(v.points[0]?.label).toBe("confirmed");
    expect(missingIds(c)).toContain("payment_provider");
    expect(status(c, "pages_features")).toBe("confirmed");
  });

  it("naming the provider covers it", () => {
    const { c } = review("We need online payments through Razorpay.", (a) => [cite(a, "feature", "Online payments through Razorpay", "online payments through Razorpay")]);
    expect(status(c, "payment_provider")).toBe("confirmed");
  });

  it("an Unclear feature raises no detail questions", () => {
    const { c } = review("Maybe online payments.", (a) => [cite(a, "feature", "Online payments", "online payments")]);
    expect(c.entries.some((e) => e.id === "payment_provider")).toBe(false);
  });

  it("a detail can be covered by another sentence ('We will send the menu.')", () => {
    const { c } = review("We need a menu page. We will send the menu next week.", (a) => [
      cite(a, "page", "Menu page", "a menu page"),
      cite(a, "responsibility", "Client sends the menu", "We will send the menu"),
    ]);
    expect(status(c, "menu_content")).toBe("confirmed");
  });

  it("a contact form needs to say where messages go, unless an address is given for it", () => {
    expect(missingIds(computeCoverage({ points: [pt("feature", "Contact form")] }))).toContain("form_recipient");
    expect(status(computeCoverage({ points: [pt("feature", "Contact form"), pt("feature", "Form messages go to email")] }), "form_recipient")).toBe("confirmed");
  });

  it("'email' elsewhere does not answer where orders go ('with' rule)", () => {
    const c = computeCoverage({ points: [pt("feature", "Online ordering"), pt("content", "Email address on the contact page")] });
    expect(status(c, "order_handling")).toBe("missing");
    expect(status(computeCoverage({ points: [pt("feature", "Online ordering"), pt("feature", "Orders notified on WhatsApp")] }), "order_handling")).toBe("confirmed");
  });

  it("one detail raised by two features appears once", () => {
    const c = computeCoverage({ points: [pt("feature", "Online ordering"), pt("feature", "Online payments")] });
    expect(c.missing.filter((m) => m.id === "payment_provider")).toHaveLength(1);
    expect(c.missing.find((m) => m.id === "payment_provider")?.parentPointIds).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------ constraints */

describe("constraints are checked part by part", () => {
  it("a budget alone leaves hosting and domain Missing, asked on its own", () => {
    const c = computeCoverage({ points: [pt("constraint", "Budget is ₹40,000")] });
    expect(status(c, "constraints")).toBe("partial");
    const m = c.missing.find((x) => x.id === "constraints");
    expect(m?.label).toBe("Constraints: hosting and domain");
    expect(m?.ask).toBe("Do you already have a domain name and hosting, or should we arrange them?");
  });

  it("hosting stated as a responsibility counts", () => {
    const c = computeCoverage({ points: [pt("responsibility", "Client already has hosting and a domain"), pt("constraint", "Budget is 50k")] });
    expect(status(c, "constraints")).toBe("confirmed");
  });

  it("a constraint about something else still leaves both parts open", () => {
    const c = computeCoverage({ points: [pt("constraint", "Must work on phones")] });
    expect(c.missing.find((x) => x.id === "constraints")?.parts.map((p) => p.id)).toEqual(["hosting", "budget"]);
  });

  it("for an app, the hosting question asks about a backend", () => {
    const c = computeCoverage({ points: [pt("constraint", "Budget is 2 lakhs")], userType: "mobile_app" });
    expect(c.missing.find((x) => x.id === "constraints")?.ask).toContain("server or backend");
  });
});

/* ------------------------------------------------------------------ project type and packs (I2) */

describe("project type", () => {
  const type = (text: string, o: { userType?: ProjectType; modelType?: ProjectType } = {}) => detectProjectType(analyse(text), o);

  it.each([
    ["We need a website for our clinic.", "website"],
    ["I want an online store for my sarees.", "ecommerce"],
    ["Build an Android app for our gym.", "mobile_app"],
    ["We need a mobile app for our online store.", "mobile_app"],
    ["A web app for managing invoices.", "website"],
    ["Our website needs a shopping cart and checkout.", "ecommerce"],
    ["Maybe an app later. For now a website.", "website"],
    ["Not an app, just a simple website.", "website"],
  ] as const)("%s → %s", (text, expected) => {
    expect(type(text).type).toBe(expected);
  });

  it("the user's choice wins; the AI's guess is used only without word signals", () => {
    expect(type("We need a website.", { userType: "ecommerce" })).toMatchObject({ type: "ecommerce", source: "user" });
    expect(type("We need a website.", { modelType: "mobile_app" })).toMatchObject({ type: "website", source: "rules" });
    expect(type("Please make something for our launch.", { modelType: "mobile_app" })).toMatchObject({ type: "mobile_app", source: "model" });
    expect(type("Please make something for our launch.")).toMatchObject({ type: "other", source: "default" });
  });
});

describe("context packs (I2)", () => {
  it("e-commerce: payment, delivery, catalogue, order handling, store policies", () => {
    const { c } = review("We want an online store to sell our sarees.", (a) => [cite(a, "deliverable", "Online store for sarees", "an online store to sell our sarees")]);
    expect(c.projectType.type).toBe("ecommerce");
    const pack = c.entries.filter((e) => e.pack === "ecommerce").map((e) => e.id);
    expect(pack.sort()).toEqual(["catalogue_content", "delivery", "order_handling", "payment_methods", "payment_provider", "store_policies"]);
  });

  it("no delivery question when the store sells digital products", () => {
    const { c } = review("We want an online store to sell our ebooks.", (a) => [cite(a, "deliverable", "Online store for ebooks", "an online store to sell our ebooks")]);
    expect(status(c, "delivery")).toBe("not_relevant");
    expect(missingIds(c)).not.toContain("delivery");
  });

  it("mobile app: platforms, store accounts, backend; 'Android' covers platforms", () => {
    const { c } = review("Build an Android app for our gym members.", (a) => [cite(a, "deliverable", "Android app for gym members", "an Android app for our gym members")]);
    expect(c.projectType.type).toBe("mobile_app");
    expect(status(c, "app_platforms")).toBe("confirmed");
    expect(missingIds(c)).toEqual(expect.arrayContaining(["store_accounts", "app_backend"]));
    expect(c.missing.find((m) => m.id === "definition_of_done")?.ask).toContain("call the app finished");
  });

  it("'Not needed' removes a pack or detail item; core topics cannot be dismissed", () => {
    const c = computeCoverage({ points: [pt("feature", "Online payments")], userType: "website", dismissed: ["payment_provider", "brand_assets", "definition_of_done"] });
    expect(status(c, "payment_provider")).toBe("not_needed");
    expect(status(c, "brand_assets")).toBe("not_needed");
    expect(missingIds(c)).not.toContain("payment_provider");
    expect(missingIds(c)).toContain("definition_of_done");
  });

  it("changing the type changes the pack, never the core topics (I2 done-when)", () => {
    const points = [pt("deliverable", "A website"), pt("page", "Home page")];
    const core = (t: ProjectType) => computeCoverage({ points, userType: t }).entries.filter((e) => e.kind === "core").map((e) => [e.id, e.status]);
    for (const t of PROJECT_TYPES) expect(core(t)).toEqual(core("website"));
    expect(computeCoverage({ points, userType: "not_a_request" }).entries.some((e) => e.kind === "pack")).toBe(false);
  });

  it("a shared item raised by a feature and by the pack appears once", () => {
    const c = computeCoverage({ points: [pt("feature", "Online payments")], userType: "ecommerce" });
    const items = c.missing.filter((m) => m.id === "payment_provider");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "detail", pack: "ecommerce" });
  });
});

/* ------------------------------------------------------------------ ordering and invariants */

describe("ordering and invariants", () => {
  it("Missing is ordered what → when → who → done → constraints → style", () => {
    const c = computeCoverage({ points: [pt("page", "Menu page"), pt("page", "Contact page")], userType: "website" });
    const ranks = c.missing.map((m) => RANKS.indexOf(m.rank));
    expect(ranks).toEqual([...ranks].sort((x, y) => x - y));
  });

  it("is deterministic", () => {
    const run = () => review(BAKERY, (a) => [cite(a, "page", "Pages: Home, Menu, Contact", "home, menu and contact pages")]).c;
    expect(run()).toEqual(run());
  });

  it("property: core topics are always checked, nothing covered is Missing, ids are unique", async () => {
    const topics: Topic[] = ["deliverable", "page", "feature", "content", "date", "responsibility", "constraint", "acceptance", "style", "exclusion"];
    const values = ["Website", "Menu page", "Online ordering", "Photos by client", "15 January", "Budget 50k", "Hosting by us", "Contact form", "Gallery", "Login"];
    const point = fc.record({
      topic: fc.constantFrom(...topics),
      value: fc.constantFrom(...values),
      label: fc.constantFrom("confirmed" as const, "unclear" as const, "out_of_scope" as const),
    });
    await fc.assert(
      fc.property(fc.array(point, { maxLength: 8 }), fc.constantFrom(...PROJECT_TYPES), fc.subarray(["payment_provider", "brand_assets", "content"]), (ps, type, dismissed) => {
        const points = ps.map((p, i) => ({ ...p, id: `q${i}` }));
        const c = computeCoverage({ points, userType: type, dismissed });
        const core = c.entries.filter((e) => e.kind === "core").map((e) => e.id);
        if (core.length !== 7) return false;
        const ids = c.missing.map((m) => m.id);
        if (new Set(ids).size !== ids.length) return false;
        for (const m of c.missing) {
          const e = c.entries.find((x) => x.id === m.id);
          if (!e || (e.status !== "missing" && e.status !== "partial")) return false;
        }
        return true;
      }),
      { numRuns: 300 },
    );
  });
});

/* ------------------------------------------------------------------ scenario sets */

import { COVERAGE_DEV, COVERAGE_SECOND, COVERAGE_UNSEEN, type Scenario } from "./coverage-scenarios";

function score(set: readonly Scenario[]) {
  let expected = 0;
  let raisedRight = 0;
  let raised = 0;
  let typeRight = 0;
  for (const s of set) {
    const { c } = review(s.text, (a) => s.items.map((i) => cite(a, i.topic, i.value, i.phrase, i.label ?? "confirmed")));
    const ids = c.missing.map((m) => m.id);
    expected += s.missing.length;
    raised += ids.length;
    raisedRight += ids.filter((id) => s.missing.includes(id)).length;
    if (c.projectType.type === s.type) typeRight++;
  }
  return { recall: raisedRight / expected, precision: raisedRight / raised, type: typeRight / set.length };
}

describe("scenario sets (labels are ours)", () => {
  it("development set: every gap raised, nothing extra, every type right", () => {
    expect(score(COVERAGE_DEV)).toEqual({ recall: 1, precision: 1, type: 1 });
  });

  it("second set (informed v1.2.0): recall ≥ 0.95, nothing extra", () => {
    const s = score(COVERAGE_SECOND);
    expect(s.recall).toBeGreaterThanOrEqual(0.95);
    expect(s.precision).toBe(1);
    expect(s.type).toBe(1);
  });

  it("unseen set (never tuned on): every gap raised; at least 80% of raised items expected", () => {
    const s = score(COVERAGE_UNSEEN);
    expect(s.recall).toBe(1);
    expect(s.precision).toBeGreaterThanOrEqual(0.8);
    expect(s.type).toBe(1);
  });
});
