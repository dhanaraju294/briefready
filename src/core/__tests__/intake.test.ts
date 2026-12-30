import { createSource, validateRequestText, countChars, fingerprint, isUnchanged } from "../intake/intake";
import { LIMITS } from "../contracts";
import { PS_EXAMPLE, BAKERY_MESSY } from "./fixtures";

describe("validateRequestText: one request, up to 8,000 characters, clear errors", () => {
  it("rejects empty and whitespace-only text", () => {
    for (const t of ["", "   ", "\n\t\u00A0"]) {
      const v = validateRequestText(t);
      expect(v.ok).toBe(false);
      if (!v.ok) {
        expect(v.error.code).toBe("empty");
        expect(v.error.message).toBe("Paste the client request to review it.");
      }
    }
  });

  it("accepts exactly 8,000 characters and rejects 8,001 with the count in the message", () => {
    expect(validateRequestText("a".repeat(LIMITS.maxRequestChars)).ok).toBe(true);
    const v = validateRequestText("a".repeat(LIMITS.maxRequestChars + 1));
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.error.code).toBe("too_long");
      expect(v.error.message).toContain("8,001");
      expect(v.error.message).toContain("8,000");
    }
  });

  it("counts an emoji as one character, like the user sees it", () => {
    expect(countChars("🚀🚀")).toBe(2);
    expect("🚀🚀".length).toBe(4);
    expect(validateRequestText("a" + "🚀".repeat(LIMITS.maxRequestChars - 1)).ok).toBe(true);
    expect(validateRequestText("a" + "🚀".repeat(LIMITS.maxRequestChars)).ok).toBe(false);
  });

  it("rejects binary data and heavy control characters", () => {
    expect(validateRequestText("PK\u0003\u0004\u0000\u0000zip").ok).toBe(false);
    const v = validateRequestText("a\u0001b\u0002c\u0003");
    expect(!v.ok && v.error.code).toBe("binary");
  });

  it("rejects text with no letters or digits", () => {
    const v = validateRequestText("!!! ??? ...");
    expect(!v.ok && v.error.code).toBe("no_text");
  });

  it("warns near the limit, on stray control characters, and on very short text", () => {
    const near = validateRequestText("word ".repeat(1500));
    expect(near.ok && near.warnings.map((w) => w.code)).toContain("near_limit");
    const ctrl = validateRequestText("Need a website for my shop with a menu page\u000B and contact page please");
    expect(ctrl.ok && ctrl.warnings.map((w) => w.code)).toContain("control_chars");
    const short = validateRequestText("website ASAP");
    expect(short.ok && short.warnings.map((w) => w.code)).toEqual(["very_short"]);
    const clean = validateRequestText(PS_EXAMPLE);
    expect(clean.ok && clean.warnings).toEqual([]);
  });

  it("words the error for a client reply", () => {
    const v = validateRequestText("", "client_reply");
    expect(!v.ok && v.error.message).toBe("Paste the client reply to review it.");
  });
});

describe("createSource: the original is preserved exactly and cannot change", () => {
  it("stores the text exactly as pasted, including CRLF, NBSP and edge whitespace", () => {
    const pasted = `  ${BAKERY_MESSY}\r\n`;
    const r = createSource(pasted, { id: "s1", now: new Date("2026-12-28T10:00:00Z") });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.source.text).toBe(pasted);
      expect(r.source).toMatchObject({ id: "s1", kind: "request", createdAt: "2026-12-28T10:00:00.000Z", charCount: countChars(pasted) });
    }
  });

  it("freezes the record", () => {
    const r = createSource(PS_EXAMPLE);
    if (!r.ok) throw new Error("expected ok");
    expect(Object.isFrozen(r.source)).toBe(true);
    expect(() => {
      (r.source as { text: string }).text = "changed";
    }).toThrow(TypeError);
    expect(r.source.text).toBe(PS_EXAMPLE);
    expect(isUnchanged(r.source)).toBe(true);
  });

  it("gives each source a unique id", () => {
    const a = createSource(PS_EXAMPLE);
    const b = createSource(PS_EXAMPLE);
    expect(a.ok && b.ok && a.source.id !== b.source.id).toBe(true);
  });

  it("records a client reply as a separate source kind", () => {
    const r = createSource("Razorpay is fine. Live by 10 Jan.", { kind: "client_reply" });
    expect(r.ok && r.source.kind).toBe("client_reply");
  });

  it("returns the validation error instead of a source", () => {
    const r = createSource("");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("empty");
  });
});

describe("fingerprint", () => {
  it("is deterministic, 14 hex characters, and sensitive to any change", () => {
    expect(fingerprint(PS_EXAMPLE)).toBe(fingerprint(PS_EXAMPLE));
    expect(fingerprint(PS_EXAMPLE)).toMatch(/^[0-9a-f]{14}$/);
    expect(fingerprint(PS_EXAMPLE)).not.toBe(fingerprint(PS_EXAMPLE + " "));
    expect(fingerprint("a")).not.toBe(fingerprint("b"));
  });

  it("detects a changed source", () => {
    const r = createSource(PS_EXAMPLE);
    if (!r.ok) throw new Error("expected ok");
    const tampered = { ...r.source, text: "Build a website." };
    expect(isUnchanged(tampered)).toBe(false);
  });
});
