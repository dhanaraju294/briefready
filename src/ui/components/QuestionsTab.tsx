import { useEffect, useId, useRef, useState } from "react";
import { MAX_QUESTIONS } from "../../core/questions/questions";
import type { ReviewEdits, RevisedReview } from "../../core/brief/revise";
import { addQuestion, removeQuestion, setAddedQuestion, setOpening, setQuestion } from "../edits";
import { AddLine, InlineEdit, useAnnounce, UserTag } from "./primitives";

interface Props {
  readonly review: RevisedReview;
  readonly edit: (u: (e: ReviewEdits) => ReviewEdits) => void;
  readonly focus: number | null;
  readonly onFocused: () => void;
}

/** F8: up to six questions, ranked by the rework they prevent, ready to send. */
export function QuestionsTab({ review, edit, focus, onFocused }: Props) {
  const id = useId();
  const announce = useAnnounce();
  const list = useRef<HTMLOListElement>(null);
  const qs = review.questions.questions;
  const added = qs.filter((q) => q.edit === "added").length;
  const [opening, setOpeningDraft] = useState(review.opening);
  useEffect(() => setOpeningDraft(review.opening), [review.opening]);

  useEffect(() => {
    if (focus === null) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-q='${focus}']`);
    el?.focus();
    onFocused();
  }, [focus, onFocused]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="text-[18px] font-medium">Questions ready to copy</h3>
        <p className="mt-1 text-[13px] text-ink-3">Ranked by the rework each answer prevents. The grey notes explain the order to you and are left out of the copied message.</p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-o`} className="text-[14px] font-medium">
          Opening line
        </label>
        <textarea
          id={`${id}-o`}
          rows={2}
          value={opening}
          maxLength={300}
          onChange={(e) => setOpeningDraft(e.target.value)}
          onBlur={() => {
            if (opening !== review.opening) {
              edit((x) => setOpening(x, opening));
              announce("Opening line updated.");
            }
          }}
          className="w-full resize-y rounded-xl border border-line-strong bg-card px-4 py-3 text-[15px] text-ink focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent"
        />
        <p className="text-[13px] text-ink-3">Sent before the questions. Make it sound like you, or leave it empty.</p>
      </div>

      {qs.length === 0 ? (
        <p className="rounded-2xl border border-line bg-card px-5 py-6 text-[14px] text-ink-2">No questions: nothing important is missing or unclear. Add one if you need to.</p>
      ) : (
        <ol ref={list} className="divide-y divide-line rounded-2xl border border-line bg-card" aria-label="Questions">
          {qs.map((q, i) => (
            <li key={q.id} data-q={i + 1} tabIndex={-1} className="group/row grid grid-cols-[28px_minmax(0,1fr)] gap-3 px-5 py-4 focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
              <span aria-hidden="true" className="pt-1 font-mono text-[14px] text-ink-3 tabular-nums">
                {i + 1}
              </span>
              <InlineEdit
                value={q.text}
                label={`Edit question ${i + 1}`}
                multiline
                onSave={(t) => {
                  edit((x) => (q.edit === "added" ? setAddedQuestion(x, q.id, t) : setQuestion(x, q.id, t)));
                  announce(t.trim() ? `Question ${i + 1} updated.` : `Question ${i + 1} removed.`);
                }}
                onRemove={() => {
                  edit((x) => (q.edit === "added" ? setAddedQuestion(x, q.id, "") : removeQuestion(x, q.id)));
                  announce(`Question ${i + 1} removed.`);
                }}
                removeLabel={`Remove question ${i + 1}`}
              >
                <span className="text-[15px] leading-relaxed text-ink">
                  <span className="sr-only">Question {i + 1}: </span>
                  {q.text}
                </span>
                {q.edit !== "none" ? (
                  <span className="ml-2">
                    <UserTag kind={q.edit} />
                  </span>
                ) : null}
                {q.note && q.edit !== "added" ? <span className="mt-1 block text-[13px] text-ink-3">({q.note})</span> : null}
              </InlineEdit>
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-col gap-2">
        <AddLine
          label="Add a question"
          placeholder="Ask in plain words"
          disabled={added >= MAX_QUESTIONS}
          onAdd={(t) => {
            edit((x) => addQuestion(x, t));
            announce("Question added. Tagged added by you.");
          }}
        />
        <p className="text-[13px] text-ink-3">
          At most {MAX_QUESTIONS}. A question you add takes the place of the lowest-ranked one. Examples inside a question are options for the client to react to; they are never written into the brief.
        </p>
      </div>

      {review.questions.overflow.length > 0 ? (
        <details className="rounded-2xl border border-line bg-card px-5 py-3">
          <summary className="cursor-pointer text-[14px] text-ink-2">
            {review.questions.overflow.length} more {review.questions.overflow.length === 1 ? "question" : "questions"} below the cap
          </summary>
          <ul className="mt-2 flex flex-col gap-2 pb-2 text-[14px] text-ink-2">
            {review.questions.overflow.map((q) => (
              <li key={q.id}>{q.text}</li>
            ))}
          </ul>
          <p className="pb-1 text-[13px] text-ink-3">Remove a question above and the next one moves up.</p>
        </details>
      ) : null}
    </div>
  );
}
