import { useEffect, useId, useRef, useState } from "react";
import { MAX_QUESTIONS } from "../../core/questions/questions";
import type { ReviewEdits, RevisedReview } from "../../core/brief/revise";
import type { AnswerStatus, SentQuestion } from "../../core/reply/answers";
import { addQuestion, removeQuestion, setAddedQuestion, setOpening, setQuestion } from "../edits";
import { ANSWER_WORDS, replySummary } from "../view";
import { AddLine, Button, InlineEdit, useAnnounce, UserTag } from "./primitives";

interface Props {
  readonly review: RevisedReview;
  readonly edit: (u: (e: ReviewEdits) => ReviewEdits) => void;
  readonly focus: number | null;
  readonly onFocused: () => void;
  readonly reply?: { readonly text: string; readonly sent: readonly SentQuestion[] } | null;
  /** Returns an error message, or null when the reply was matched. */
  readonly onReply?: (text: string) => string | null;
  readonly onRemoveReply?: () => void;
}

/** F8: up to six questions, ranked by the rework they prevent, ready to send. */
export function QuestionsTab({ review, edit, focus, onFocused, reply = null, onReply, onRemoveReply }: Props) {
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

  const replyPanel = onReply ? <ReplyPanel review={review} reply={reply} onReply={onReply} onRemove={onRemoveReply} /> : null;

  return (
    <div className="flex flex-col gap-6">
      {reply ? replyPanel : null}
      <div>
        <h3 className="text-[18px] font-medium">{reply ? "Questions still open" : "Questions ready to copy"}</h3>
        <p className="mt-1 text-[13px] text-ink-3">
          {reply ? "After the client's reply: answered questions are gone, the rest are as they were. " : ""}Ranked by the rework each answer prevents. The grey notes explain the order to you and are left out of the copied message.
        </p>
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

      {reply ? null : replyPanel}
    </div>
  );
}

const STATUS_CLASS: Record<AnswerStatus, string> = {
  answered: "bg-ok-bg text-ok-ink",
  partly: "bg-unc-bg text-unc-ink",
  not_settled: "bg-unc-bg text-unc-ink",
  unclear_which: "bg-unc-bg text-unc-ink",
  no_answer: "bg-raised text-ink-2",
};

/** Plan I3: paste the client's answer; each answer settles only what its question asked. */
function ReplyPanel({
  review,
  reply,
  onReply,
  onRemove,
}: {
  review: RevisedReview;
  reply: { readonly text: string; readonly sent: readonly SentQuestion[] } | null;
  onReply: (text: string) => string | null;
  onRemove?: (() => void) | undefined;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) area.current?.focus();
  }, [open]);

  const start = (): void => {
    setDraft(reply?.text ?? "");
    setProblem(null);
    setOpen(true);
  };
  const submit = (): void => {
    const p = onReply(draft);
    setProblem(p);
    if (!p) setOpen(false);
  };

  const form = (
    <div className="flex flex-col gap-3">
      <label htmlFor={`${id}-r`} className="text-[14px] font-medium">
        The client's reply
      </label>
      <textarea
        ref={area}
        id={`${id}-r`}
        rows={7}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setProblem(null);
        }}
        aria-invalid={problem ? true : undefined}
        aria-describedby={`${id}-h${problem ? ` ${id}-e` : ""}`}
        placeholder={"1. Phone, WhatsApp and the map\n2. That is the live date\n…"}
        className="w-full resize-y rounded-xl border border-line-strong bg-paper px-4 py-3 font-serif text-[16px] leading-relaxed text-ink focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent"
      />
      <p id={`${id}-h`} className="text-[13px] text-ink-3">
        Numbered answers, quoted questions or plain sentences all work. Nothing leaves your device.
      </p>
      {problem ? (
        <p id={`${id}-e`} role="alert" className="text-[14px] text-mis-ink">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={submit}>
          Match answers
        </Button>
        <Button variant="quiet" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );

  if (!reply) {
    return (
      <section aria-labelledby={`${id}-t`} className="rounded-2xl border border-line bg-card px-5 py-5">
        <h3 id={`${id}-t`} className="text-[15px] font-medium">
          Client's reply
        </h3>
        <p className="mt-1 max-w-[40rem] text-[14px] text-ink-2">When the client answers these questions, paste the reply. Each answer settles only what its question asked; everything else stays as it is.</p>
        <div className="mt-4">{open ? form : <Button onClick={start}>Paste the client's reply</Button>}</div>
      </section>
    );
  }

  const blocks = new Map((review.reply?.blocks ?? []).map((b) => [b.n, b]));
  return (
    <section aria-labelledby={`${id}-t`} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <div>
          <h3 id={`${id}-t`} className="text-[18px] font-medium">
            Client's reply
          </h3>
          <p className="mt-1 text-[14px] text-ink-2">{replySummary(review)}</p>
        </div>
        {open ? null : (
          <div className="flex gap-2">
            <Button size="sm" onClick={start}>
              Edit reply
            </Button>
            {onRemove ? (
              <Button size="sm" variant="quiet" onClick={onRemove}>
                Remove reply
              </Button>
            ) : null}
          </div>
        )}
      </div>
      {open ? <div className="rounded-2xl border border-line bg-card px-5 py-5">{form}</div> : null}
      <ol className="divide-y divide-line rounded-2xl border border-line bg-card" aria-label="Questions sent and what the reply says">
        {reply.sent.map((q) => {
          const b = blocks.get(q.n);
          const st: AnswerStatus = b?.status ?? "no_answer";
          return (
            <li key={q.n} className="grid grid-cols-[28px_minmax(0,1fr)] gap-3 px-5 py-4">
              <span aria-hidden="true" className="pt-0.5 font-mono text-[14px] text-ink-3 tabular-nums">
                {q.n}
              </span>
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <span className="text-[14px] text-ink-2">
                    <span className="sr-only">Question {q.n}: </span>
                    {q.text}
                  </span>
                  <span className={`inline-flex h-6 shrink-0 items-center self-start rounded-md px-2 text-[12px] font-medium whitespace-nowrap ${STATUS_CLASS[st]}`}>{ANSWER_WORDS[st]}</span>
                </div>
                {b?.quote ? <span className="font-mono text-[13px] text-ink">“{b.quote.length > 160 ? `${b.quote.slice(0, 157)}…` : b.quote}”</span> : null}
                {b?.why ? <span className="text-[13px] text-ink-3">{b.why}</span> : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
