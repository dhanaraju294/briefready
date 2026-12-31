/**
 * Prepare a client reply for the reply round (Module 12). Runs entirely on the device: answers are
 * matched to the questions that were sent, so no model is needed and nothing leaves the browser.
 * Statements outside the answers are read by the rule reviewer, then verified against the reply.
 */
import { outcomeFromRules } from "../ai/assemble";
import { validateRequestText, type ValidationResult } from "../intake/intake";
import { reviewWithRules } from "../rules/review";
import { analyseSource } from "../verify/verify";
import type { SentQuestion } from "./answers";
import type { ReplyRoundInput } from "./merge";

/** The reply's source id: its units are R1, R2 … and its points r1 … (statements) and a1 … (answers). */
export const REPLY_SOURCE_ID = "reply";

export function validateReplyText(text: string): ValidationResult {
  return validateRequestText(text, "client_reply");
}

export function prepareReply(text: string, sent: readonly SentQuestion[]): ReplyRoundInput {
  const reply = analyseSource({ id: REPLY_SOURCE_ID, text, kind: "client_reply" });
  const review = outcomeFromRules(reply, reviewWithRules(reply, { reason: "local_only" }), "local_only");
  return { reply, sent, review };
}
