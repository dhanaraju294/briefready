/**
 * Merge a client reply into the review (plan I3): one list of points for coverage, the brief,
 * the checklist and the questions, so all four update together.
 *
 *   - Unclear request points the reply settles change label (Confirmed, Out of scope) and carry
 *     the reply's words; a point the reply leaves open is untouched.
 *   - Answers become points on the reply (a1 …) and settle exactly the decisions they answer.
 *   - Anything else the client states in the reply (r1 …) is read by the same review path as the
 *     request (AI or rules) and verified against the reply. Words already used by an answer, and
 *     the client's quotes of our own questions, are not read twice.
 *   - Conflicts between reply and request (two dates, wanted and excluded, two budgets) are found
 *     by the same comparison as within the request; both sides become Unclear and are asked about.
 */
import type { CoverageReport } from "../gaps/coverage";
import type { ReviewOutcome } from "../ai/assemble";
import type { VagueFlag } from "../scan/scan";
import { markContradictions, type ReviewPoint, type SourceAnalysis } from "../verify/verify";
import { answerReply, type ReplyAnswers, type SentQuestion } from "./answers";

export interface ReplyRoundInput {
  /** The client's reply, analysed as a `client_reply` source (units R1 …). */
  readonly reply: SourceAnalysis;
  /** The questions as they were copied for the client. */
  readonly sent: readonly SentQuestion[];
  /** The reply read like a request (AI or rules), or null when it was not run. */
  readonly review: ReviewOutcome | null;
}

export interface MergedReply {
  readonly points: readonly ReviewPoint[];
  readonly answers: ReplyAnswers;
  /** Statements read from the reply outside the answers (r1 …), after duplicates were dropped. */
  readonly statements: readonly ReviewPoint[];
  /** Ids of points that now conflict across request and reply. */
  readonly conflicts: readonly string[];
}

const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/gu, " ").trim();
const inside = (s: { start: number; end: number }, spans: readonly { start: number; end: number }[]): boolean => spans.some((u) => s.start >= u.start && s.end <= u.end);

export function mergeReply(
  request: {
    readonly points: readonly ReviewPoint[];
    readonly coverage: CoverageReport | null;
    readonly flags: readonly VagueFlag[];
    /** Points the user relabelled: an explicit label wins over the reply. */
    readonly locked?: ReadonlySet<string>;
  },
  input: ReplyRoundInput,
): MergedReply {
  const answers = answerReply({ reply: input.reply, sent: input.sent, points: request.points, coverage: request.coverage, flags: request.flags });

  const resolved = request.points.map((p): ReviewPoint => {
    const r = answers.resolutions.get(p.id);
    if (!r || request.locked?.has(p.id)) return p;
    switch (r.effect) {
      case "confirmed":
        return { ...p, label: "confirmed", check: "matched", reasons: [], notes: p.notes.filter((n) => n.code !== "asked_as_question"), reply: r };
      case "excluded":
        return { ...p, label: "out_of_scope", check: "guarded", reasons: [{ code: "excluded", text: `The client's reply leaves this out: “${r.quote}”.`, spans: [] }], reply: r };
      default:
        return { ...p, reply: r };
    }
  });

  const statements = (input.review?.verification.points ?? []).filter((p) => {
    if (p.evidence.unitIds.some((u) => answers.echoUnits.has(u))) return false;
    if (p.evidence.spans.every((s) => inside(s, answers.consumed))) return false;
    // Says what the request already says, with the same label: adds nothing.
    return !request.points.some((o) => o.topic === p.topic && o.label === p.label && norm(o.value) === norm(p.value));
  });

  // An answer that names another date or amount than the request: both sides Unclear, both quote the other.
  const clash = new Map<string, { other: ReviewPoint }[]>();
  for (const [aid, rids] of answers.conflicts) {
    const ap = answers.answerPoints.find((p) => p.id === aid);
    for (const rid of rids) {
      const rp = resolved.find((p) => p.id === rid);
      if (!ap || !rp || request.locked?.has(rid)) continue;
      clash.set(aid, [...(clash.get(aid) ?? []), { other: rp }]);
      clash.set(rid, [...(clash.get(rid) ?? []), { other: ap }]);
    }
  }
  const withClash = (p: ReviewPoint): ReviewPoint => {
    const list = clash.get(p.id);
    if (!list) return p;
    return {
      ...p,
      label: "unclear",
      check: "guarded",
      reasons: [
        ...p.reasons,
        ...list.map(({ other }) => ({
          code: "contradiction" as const,
          text: `Conflicts with “${other.evidence.quote}” in the ${other.origin === "client_reply" ? "client's reply" : "request"}.`,
          spans: [],
          other: { quote: other.evidence.quote, sourceId: other.evidence.sourceId, spans: other.evidence.spans },
        })),
      ],
    };
  };

  const all = [...resolved, ...answers.answerPoints, ...statements].map(withClash);
  const replaced = new Set(all.filter((p) => p.reply?.effect === "replaced").map((p) => p.id));
  const marked = markContradictions(all.filter((p) => !replaced.has(p.id)), { acrossSourcesOnly: true });
  const byId = new Map(marked.map((p) => [p.id, p]));
  const points = all.map((p) => byId.get(p.id) ?? p);
  const conflicts = points
    .filter((p) => p.reasons.some((r) => r.code === "contradiction" && r.other && r.other.sourceId !== p.evidence.sourceId))
    .map((p) => p.id);

  return { points, answers, statements: points.filter((p) => statements.some((s) => s.id === p.id)), conflicts };
}
