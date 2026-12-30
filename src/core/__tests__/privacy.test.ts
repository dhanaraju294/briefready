import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ModelReview } from "../contracts";
import { detectSensitive, entropy, luhnValid, verhoeffValid, type SensitiveKind } from "../privacy/detect";
import { maskSummary, maskText, maskUnits, renderMaskedUnits, restore, restoreReview } from "../privacy/mask";
import { analyseSource, verifyItems } from "../verify/verify";
import { COVERAGE_DEV, COVERAGE_SECOND, COVERAGE_UNSEEN } from "./coverage-scenarios";
import { BAKERY, BAKERY_MESSY, PS_EXAMPLE } from "./fixtures";
import { GOLDEN_RULES, CHAT_RULES } from "./golden-rules";
import { MASK_DEV, MASK_SECOND, MASK_UNSEEN, type MaskCase } from "./privacy-sets";
import { RULES_DEV, RULES_SECOND, RULES_UNSEEN } from "./rules-scenarios";
import { VAGUE_DEVSET, VAGUE_SECOND, VAGUE_UNSEEN_2 } from "./vague-devset";
import { VERIFY_HELDOUT } from "./verify-heldout";

const kinds = (text: string) => detectSensitive(text).map((f) => [f.kind, f.text] as const);
const one = (text: string): [SensitiveKind, string] | undefined => {
  const f = detectSensitive(text);
  return f.length === 1 ? [f[0]!.kind, f[0]!.text] : undefined;
};

describe("checksums (published test vectors)", () => {
  it("Luhn: 79927398713 and 4111 1111 1111 1111 pass; a changed digit fails", () => {
    expect(luhnValid("79927398713")).toBe(true);
    expect(luhnValid("4111111111111111")).toBe(true);
    expect(luhnValid("4111111111111112")).toBe(false);
  });
  it("Verhoeff: 2363 passes (the textbook example); every single-digit error is caught", () => {
    expect(verhoeffValid("2363")).toBe(true);
    expect(verhoeffValid("2364")).toBe(false);
    const good = "491827364553";
    expect(verhoeffValid(good)).toBe(true);
    for (let i = 0; i < good.length; i++) {
      for (let d = 0; d < 10; d++) {
        if (String(d) === good[i]) continue;
        expect(verhoeffValid(good.slice(0, i) + d + good.slice(i + 1))).toBe(false);
      }
    }
  });
  it("entropy: a repeated character has none; random-looking keys have a lot", () => {
    expect(entropy("aaaaaaaa")).toBe(0);
    expect(entropy("aB3dE5gH7jK9mN1pQ3sT5vW7")).toBeGreaterThan(3.8);
  });
});

describe("recognisers", () => {
  it.each([
    ["Call 9848022338", "PHONE", "9848022338"],
    ["Call 98480 22338", "PHONE", "98480 22338"],
    ["Call 984-802-2338", "PHONE", "984-802-2338"],
    ["Call +91 98480 22338", "PHONE", "+91 98480 22338"],
    ["Call +91-9848022338", "PHONE", "+91-9848022338"],
    ["Call 09848022338", "PHONE", "09848022338"],
    ["Call 919848022338", "PHONE", "919848022338"],
    ["Office 0891-2345678", "PHONE", "0891-2345678"],
    ["Office (040) 2345 6789", "PHONE", "(040) 2345 6789"],
    ["Toll free 1800-123-4567", "PHONE", "1800-123-4567"],
    ["US office +1 (213) 373-4253", "PHONE", "+1 (213) 373-4253"],
    ["London +44 20 7946 0958", "PHONE", "+44 20 7946 0958"],
    ["Write to a.b-c+tag@mail.example.co.in today", "EMAIL", "a.b-c+tag@mail.example.co.in"],
    ["Pay ravi.k@okicici", "UPI", "ravi.k@okicici"],
    ["Pay 9848022338@ybl", "UPI", "9848022338@ybl"],
    ["PAN ABCPK1234L", "PAN", "ABCPK1234L"],
    ["pan no: abcpk1234l", "PAN", "abcpk1234l"],
    ["GSTIN 37ABCPK1234L1Z5", "GSTIN", "37ABCPK1234L1Z5"],
    ["Aadhaar 4918 2736 4553", "AADHAAR", "4918 2736 4553"],
    ["aadhar no 4918 2736 4554", "AADHAAR", "4918 2736 4554"],
    ["Card 4111-1111-1111-1111", "CARD", "4111-1111-1111-1111"],
    ["RuPay 6070123456789017", "CARD", "6070123456789017"],
    ["a/c no 50100234567890", "ACCOUNT", "50100234567890"],
    ["password: Bakery@2024", "SECRET", "Bakery@2024"],
    ["pwd = x7#kL", "SECRET", "x7#kL"],
    ["OTP is 482913", "SECRET", "482913"],
    ["the password is Sunrise2025", "SECRET", "Sunrise2025"],
    ["key AKIAIOSFODNN7EXAMPLE", "SECRET", "AKIAIOSFODNN7EXAMPLE"],
    ["stripe sk_live_4eC39HqLyjWDarjtT1zdp7dc", "SECRET", "sk_live_4eC39HqLyjWDarjtT1zdp7dc"],
    ["google AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q", "SECRET", "AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q"],
    ["Reset: https://app.example.com/reset?token=Zx81Qp", "LINK", "https://app.example.com/reset?token=Zx81Qp"],
    ["Login at https://admin:hunter22@example.com/wp-admin", "LINK", "https://admin:hunter22@example.com/wp-admin"],
    ["Docs: https://docs.google.com/document/d/1x2Y3z4AbCdEfGhIjKl/edit", "LINK", "https://docs.google.com/document/d/1x2Y3z4AbCdEfGhIjKl/edit"],
    ["Chat on wa.me/919848022338", "LINK", "wa.me/919848022338"],
  ] as const)("%s → %s", (text, kind, value) => {
    expect(one(text)).toEqual([kind, value]);
  });

  it("regressions found by the 20,000-run stress test", () => {
    // a number glued to a password does not start a phone run that swallows the next number
    expect(kinds("password: Abc@1234 0891-2345678 9848022338")).toEqual([["SECRET", "Abc@1234"], ["PHONE", "0891-2345678"], ["PHONE", "9848022338"]]);
    // money words count only on the same line, and "Rs" before an amount belongs to that amount
    expect(kinds("Call 9848022338\nRs 5000 budget")).toEqual([["PHONE", "9848022338"]]);
    expect(kinds("9848022338 Rs 5000")).toEqual([["PHONE", "9848022338"]]);
    // neighbouring numbers that run together are split into valid sub-runs
    expect(kinds("9848022338 12000 visitors")).toEqual([["PHONE", "9848022338"]]);
    // a container wins over what is inside it
    expect(kinds("Pay 9848022338@ybl")).toEqual([["UPI", "9848022338@ybl"]]);
  });

  it.each([
    "Budget is ₹40,000.",
    "Budget Rs 9848022338 is a typo but money is money",
    "Around 1,50,000 rupees.",
    "We need it by 15/01/2027 or 15-01-2027 or 15.01.2027.",
    "PIN code 530001, near the bus stand.",
    "We get 12000 visitors a month and 1500 orders.",
    "Version 2.1.3, released 2026.",
    "Call me at 10.30 tomorrow.",
    "Order #48213 and invoice INV-2026-0042.",
    "IFSC SBIN0001234.",
    "Like www.starbucks.com and https://sweettreats.in/menu.",
    "Our Instagram is @sweettreats_vizag.",
    "The password is required for login.",
    "Add a password reset page and an OTP login.",
    "Token based login, please.",
    "10% off, 4G, 3 seconds, 6 pages.",
  ])("leaves alone: %s", (text) => {
    expect(kinds(text)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ labelled sets */

/** The only request texts in the repository that really contain such values. */
const KNOWN_TRUE = [
  ["Our CA firm needs a 4 page website with an enquiry", [["EMAIL", "info@sharmaassociates.in"]]],
  ["Website for a dental clinic in Guntur. Pages: home", [["EMAIL", "reception@clinic.in"]]],
  ["Her email is Jane.Doe@example.com. I sent her an e", [["EMAIL", "Jane.Doe@example.com"]]],
  ["About 2.5 lakh. See bakery.in/menu or mail orders@", [["EMAIL", "orders@bakery.co.in"]]],
  ["Open 10 a.m. to 9 p.m. daily. Call No. 98480 22338", [["PHONE", "98480 22338"]]],
];

function score(set: readonly MaskCase[]) {
  let tp = 0, expected = 0, found = 0;
  for (const c of set) {
    const e = new Set(c.expect.map(([k, t]) => `${k}|${t}`));
    const g = new Set(detectSensitive(c.text).map((f) => `${f.kind}|${f.text}`));
    expected += e.size;
    found += g.size;
    for (const x of g) if (e.has(x)) tp++;
  }
  return { recall: expected ? tp / expected : 1, precision: found ? tp / found : 1 };
}

describe("labelled sets (see REVIEW_DESIGN part 12)", () => {
  it("DEV (tuned on): 20/20", () => expect(score(MASK_DEV)).toEqual({ recall: 1, precision: 1 }));
  it("SECOND (scored before any fix): 11/11", () => expect(score(MASK_SECOND)).toEqual({ recall: 1, precision: 1 }));
  it("UNSEEN (scored once, never tuned): 10/10", () => expect(score(MASK_UNSEEN)).toEqual({ recall: 1, precision: 1 }));

  it("no false positives on any request text in the repository (150+ messages)", () => {
    const texts = [
      PS_EXAMPLE, BAKERY, BAKERY_MESSY,
      ...[...COVERAGE_DEV, ...COVERAGE_SECOND, ...COVERAGE_UNSEEN].map((s) => s.text),
      ...[...RULES_DEV, ...RULES_SECOND, ...RULES_UNSEEN].map((s) => s.text),
      ...[...VAGUE_DEVSET, ...VAGUE_SECOND, ...VAGUE_UNSEEN_2].map((c) => c.text),
      ...VERIFY_HELDOUT.map((c) => c.text),
      ...GOLDEN_RULES.map((g) => g.text),
      ...CHAT_RULES.map((c) => c.text),
    ];
    expect(texts.length).toBeGreaterThan(150);
    const flagged = texts.map((t) => [t.slice(0, 50), kinds(t).map(([k, v]) => [k, v])] as const).filter(([, k]) => k.length > 0);
    // Only texts that really hold such values may be flagged: list them, so a new one fails the test.
    expect(flagged).toEqual(KNOWN_TRUE);
  });
});

/* ------------------------------------------------------------------ masking */

describe("masking and restoring", () => {
  const text = "Hi, I'm Priya (priya@sweet.in, 98480 22338). Call +91 98480 22338 after 6. Hosting pwd: Treats#99.";

  it("same value, same placeholder; numbered per kind; the keyword stays visible", () => {
    const m = maskText(text);
    expect(m.masked).toBe("Hi, I'm Priya ([EMAIL-1], [PHONE-1]). Call [PHONE-1] after 6. Hosting pwd: [SECRET-1].");
    expect([...m.vault]).toEqual([["[EMAIL-1]", "priya@sweet.in"], ["[PHONE-1]", "98480 22338"], ["[SECRET-1]", "Treats#99"]]);
  });

  it("never issues a placeholder the client already wrote", () => {
    const m = maskText("Template says [PHONE-1]; my real number is 9848022338.");
    expect(m.masked).toBe("Template says [PHONE-1]; my real number is [PHONE-2].");
    expect(restore("Call [PHONE-2]", m.vault)).toBe("Call 9848022338");
    expect(restore("Literal [PHONE-1]", m.vault)).toBe("Literal [PHONE-1]");
  });

  it("restores tolerant spellings and leaves unknown placeholders alone", () => {
    const m = maskText(text);
    expect(restore("Phone [PHONE_1], mail [ EMAIL-1 ], other [PHONE-7]", m.vault)).toBe("Phone 98480 22338, mail priya@sweet.in, other [PHONE-7]");
  });

  it("units keep their ids and offsets; only the rendered text is masked", () => {
    const a = analyseSource({ id: "src", text, kind: "request" });
    const m = maskText(text);
    const masked = maskUnits(a.units, text, m);
    expect(masked.map((u) => [u.id, u.start, u.end])).toEqual(a.units.map((u) => [u.id, u.start, u.end]));
    const rendered = renderMaskedUnits(a.units, text, m);
    for (const secret of ["priya@sweet.in", "98480 22338", "Treats#99"]) expect(rendered).not.toContain(secret);
    expect(rendered).toContain("[S2] Call [PHONE-1] after 6.");
  });

  it("a model phrase copied from the masked text verifies against the client's real words", () => {
    const a = analyseSource({ id: "src", text, kind: "request" });
    const m = maskText(text);
    const fromModel: ModelReview = {
      projectType: "website",
      items: [{ topic: "other", value: "Client's phone: [PHONE-1]", label: "confirmed", units: ["S2"], phrase: "Call [PHONE-1] after 6", reason: "" }],
      vagueTerms: [],
    };
    const restored = restoreReview(fromModel, m, a.units);
    const v = verifyItems(a, restored.items, "ai");
    expect(v.couldNotVerify).toEqual([]);
    // S2 spells the number "+91 98480 22338", so that is the spelling restored for this point.
    expect(v.points[0]?.value).toBe("Client's phone: +91 98480 22338");
    expect(v.points[0]?.evidence.quote).toBe("Call +91 98480 22338 after 6");
    expect(v.points[0]?.evidence.precision).toBe("phrase");
  });

  it("summary in plain words", () => {
    expect(maskSummary(maskText(text))).toBe("1 password or key, 1 email address and 1 phone number hidden from the AI");
    expect(maskSummary(maskText(BAKERY))).toBe("Nothing to hide was found");
  });

  it("a request with nothing sensitive is sent exactly as written", () => {
    for (const t of [BAKERY, PS_EXAMPLE, ...RULES_DEV.map((s) => s.text)]) expect(maskText(t).masked).toBe(t);
  });
});

/** Put each finding's own text back at its own placeholder, left to right. */
function positional(m: ReturnType<typeof maskText>): string {
  let i = 0;
  return m.masked.replace(/\[[A-Z]+-\d+\]/gu, (ph) => {
    const f = m.findings[i];
    if (f?.placeholder !== ph) return ph; // a literal placeholder the client wrote
    i++;
    return f.text;
  });
}
const multiSpelling = (m: ReturnType<typeof maskText>) => m.findings.some((f) => m.vault.get(f.placeholder) !== f.text);

describe("properties", () => {
  const filler = fc.constantFrom("We need a website.", "Budget ₹30,000.", "Finish by 15 January.", "Home, menu and contact pages.", "12000 visitors.", "PIN code 530001.", "Thanks!", "Call me");
  const PII = ["9848022338", "+91 70321 45698", "ravi@gmail.com", "password: Abc@1234", "ravi@okaxis", "4111 1111 1111 1111", "https://site.com/x?token=Ab12", "ABCPK1234L", "0891-2345678"];
  const pii = fc.constantFrom(...PII);

  it("masking is exact and reversible, and the masked text holds none of the planted values", async () => {
    await fc.assert(
      fc.property(fc.array(fc.oneof(filler, pii), { minLength: 1, maxLength: 12 }), (parts) => {
        const text = parts.join(" ");
        const m = maskText(text);
        const planted = parts.filter((p) => PII.includes(p)).map((p) => p.replace(/^password: /u, ""));
        return positional(m) === text && (multiSpelling(m) || restore(m.masked, m.vault) === text) && planted.every((p) => !m.masked.includes(p));
      }),
      { numRuns: 300 },
    );
  });

  it("every planted value is masked", async () => {
    await fc.assert(
      fc.property(filler, pii, filler, (a, p, b) => {
        const m = maskText(`${a} ${p} ${b}`);
        return m.findings.length > 0 && !m.masked.includes(p.replace(/^password: /u, ""));
      }),
      { numRuns: 300 },
    );
  });

  it("is fast: 8,000 characters in well under 50 ms", () => {
    const text = `${BAKERY} Call 9848022338 or mail ravi@gmail.com. `.repeat(30).slice(0, 8000);
    const t0 = performance.now();
    maskText(text);
    expect(performance.now() - t0).toBeLessThan(50);
  });
});
