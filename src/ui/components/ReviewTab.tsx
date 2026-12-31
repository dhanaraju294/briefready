import { useState } from "react";
import { Undo2 } from "lucide-react";
import { relabelOptions, type ReviewEdits, type RevisedReview } from "../../core/brief/revise";
import type { PointLabel } from "../../core/verify/verify";
import { dismissFlag, markNotNeeded, reasonProblem, relabel, setUserType, undoChange } from "../edits";
import { changeText, flagViews, highlightAnnouncement, LABELS, pointReason, replyNote, reviewItems, TOPIC_WORDS, TYPE_ORDER, TYPE_WORDS, type LabelKey, type ReviewItem, type UserProjectType } from "../view";
import { LabelTag, ReasonForm, RowAction, Tbc, useAnnounce } from "./primitives";

interface Props {
  readonly review: RevisedReview;
  readonly edit: (u: (e: ReviewEdits) => ReviewEdits) => void;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly filter: LabelKey | "all";
  readonly onFilter: (f: LabelKey | "all") => void;
  readonly onAsk: (question: number) => void;
}

const quote = (s: string): string => `“${s.length > 90 ? `${s.slice(0, 87)}…` : s}”`;

export function ReviewTab({ review, edit, selectedId, onSelect, filter, onFilter, onAsk }: Props) {
  const announce = useAnnounce();
  const [open, setOpen] = useState<string | null>(null);
  const items = reviewItems(review, filter);
  const flags = flagViews(review);
  const coverage = review.coverage;

  return (
    <div className="flex flex-col gap-8">
      {coverage ? (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="ptype" className="text-[14px] text-ink-2">
              Project type
            </label>
            <select
              id="ptype"
              value={coverage.projectType.type === "not_a_request" ? "other" : coverage.projectType.type}
              onChange={(e) => {
                const t = e.target.value as UserProjectType;
                edit((x) => setUserType(x, t));
                announce(`Project type set to ${TYPE_WORDS[t]}. Missing items updated.`);
              }}
              className="h-9 rounded-lg border border-line-strong bg-card pr-8 pl-3 text-[14px] text-ink focus:outline-none focus-visible:outline-2 focus-visible:outline-accent"
            >
              {TYPE_ORDER.map((t) => (
                <option key={t} value={t}>
                  {TYPE_WORDS[t]}
                </option>
              ))}
            </select>
            {coverage.projectType.source === "user" ? (
              <span className="text-[13px] text-user-ink">
                <span aria-hidden="true">✎ </span>Chosen by you
              </span>
            ) : coverage.projectType.evidence.length > 0 ? (
              <span className="text-[13px] text-ink-3">from {[...new Set(coverage.projectType.evidence.map((e) => `“${e.text}”`))].slice(0, 3).join(", ")}</span>
            ) : null}
          </div>
          <p className="text-[13px] text-ink-3">The core topics are checked for every type.</p>
        </div>
      ) : null}

      {filter !== "all" ? (
        <div className="-mb-4 flex items-center gap-3 text-[14px] text-ink-2">
          Showing {LABELS[filter].word} only
          <RowAction onClick={() => onFilter("all")}>Show all</RowAction>
        </div>
      ) : null}

      <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-card" aria-label="Review points">
        {items.length === 0 ? <li className="px-5 py-6 text-[14px] text-ink-2">Nothing here.</li> : null}
        {items.map((it) => (
          <ItemRow
            key={it.key}
            it={it}
            selected={it.kind === "point" && it.point.id === selectedId}
            open={open === it.key}
            setOpen={(v) => setOpen(v ? it.key : null)}
            onSelect={() => {
              if (it.kind !== "point") return;
              const next = it.point.id === selectedId ? null : it.point.id;
              onSelect(next);
              if (next) announce(highlightAnnouncement(it.point));
            }}
            onAsk={onAsk}
            edit={edit}
          />
        ))}
      </ul>

      {flags.length > 0 && (filter === "all" || filter === "unclear") ? (
        <section aria-labelledby="vague-h">
          <h3 id="vague-h" className="text-[15px] font-medium">
            Vague words <span className="font-normal text-ink-3 tabular-nums">· {flags.length}</span>
          </h3>
          <p className="mt-1 text-[13px] text-ink-3">Words each reader may picture differently. Dismiss one if it is clear enough for this job.</p>
          <ul className="mt-3 flex flex-col divide-y divide-line rounded-2xl border border-line bg-card">
            {flags.map(({ flag, question }) => {
              const key = `f:${flag.id}`;
              return (
                <li key={flag.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="font-mono text-[14px] text-ink">{quote(flag.text)}</span>
                    <span className="text-[13px] text-ink-3">{flag.label}</span>
                  </div>
                  <p className="mt-1 text-[14px] text-ink-2">{flag.why}</p>
                  <p className="mt-1 text-[13px] text-ink-3">Ask for {flag.ask}</p>
                  <div className="mt-2 flex flex-wrap gap-4">
                    {question ? <RowAction onClick={() => onAsk(question)}>Asked in question {question}</RowAction> : null}
                    <RowAction onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key}>
                      Dismiss
                    </RowAction>
                  </div>
                  {open === key ? (
                    <ReasonForm
                      title={`Dismiss ${quote(flag.text)}`}
                      reasonRequired
                      reasonLabel="Why is it clear enough?"
                      validate={reasonProblem}
                      submitLabel="Dismiss"
                      onCancel={() => setOpen(null)}
                      onSubmit={(reason) => {
                        edit((x) => dismissFlag(x, flag.id, reason));
                        setOpen(null);
                        announce(`${quote(flag.text)} dismissed.`);
                      }}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {review.verification.couldNotVerify.length > 0 && filter === "all" ? (
        <section aria-labelledby="cnv-h">
          <h3 id="cnv-h" className="text-[15px] font-medium">
            Could not verify <span className="font-normal text-ink-3 tabular-nums">· {review.verification.couldNotVerify.length}</span>
          </h3>
          <p className="mt-1 text-[13px] text-ink-3">Suggested by the review, but the client's words could not be found. Not labelled, and kept out of the brief and questions.</p>
          <ul className="mt-3 flex flex-col divide-y divide-line rounded-2xl border border-line bg-card">
            {review.verification.couldNotVerify.map((u, i) => (
              <li key={i} className="px-5 py-3 text-[14px]">
                <span className="text-ink">{u.value}</span> <span className="text-ink-3">· {u.text}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {review.changes.length > 0 && filter === "all" ? (
        <section aria-labelledby="changes-h">
          <h3 id="changes-h" className="text-[15px] font-medium">
            Your changes <span className="font-normal text-ink-3 tabular-nums">· {review.changes.length}</span>
          </h3>
          <ul className="mt-3 flex flex-col divide-y divide-line rounded-2xl border border-line bg-card">
            {review.changes.map((c) => (
              <li key={`${c.kind}:${c.id}`} className="flex items-center gap-3 px-5 py-2.5 text-[14px]">
                <span aria-hidden="true" className="text-user-ink">
                  ✎
                </span>
                <span className="min-w-0 flex-1">
                  <span className="text-ink">{changeText(c.kind)}</span>
                  {c.reason ? <span className="text-ink-3"> · {quote(c.reason)}</span> : null}
                </span>
                <RowAction
                  onClick={() => {
                    edit((x) => undoChange(x, c));
                    announce(`${changeText(c.kind)}: undone.`);
                  }}
                >
                  <Undo2 aria-hidden="true" size={14} strokeWidth={1.5} />
                  Undo
                </RowAction>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ItemRow({
  it,
  selected,
  open,
  setOpen,
  onSelect,
  onAsk,
  edit,
}: {
  it: ReviewItem;
  selected: boolean;
  open: boolean;
  setOpen: (v: boolean) => void;
  onSelect: () => void;
  onAsk: (n: number) => void;
  edit: (u: (e: ReviewEdits) => ReviewEdits) => void;
}) {
  const announce = useAnnounce();
  if (it.kind === "missing") {
    const m = it.item;
    return (
      <li className="px-5 py-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
          <LabelTag label="missing" className="self-start" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span className="text-[15px] text-ink">{m.label}</span>
              <Tbc />
            </div>
            <p className="mt-1 text-[14px] text-ink-2">{m.why}</p>
            <div className="mt-2 flex flex-wrap gap-4">
              {it.question ? <RowAction onClick={() => onAsk(it.question as number)}>Asked in question {it.question}</RowAction> : null}
              {m.dismissible ? (
                <RowAction onClick={() => setOpen(!open)} aria-expanded={open}>
                  Not needed
                </RowAction>
              ) : null}
            </div>
            {open ? (
              <ReasonForm
                title={`Mark “${m.label}” as not needed`}
                reasonRequired={false}
                reasonLabel="Reason (optional)"
                validate={reasonProblem}
                submitLabel="Mark not needed"
                onCancel={() => setOpen(false)}
                onSubmit={(reason) => {
                  edit((x) => markNotNeeded(x, m.id, reason));
                  setOpen(false);
                  announce(`${m.label} marked not needed.`);
                }}
              />
            ) : null}
          </div>
        </div>
      </li>
    );
  }

  const p = it.point;
  const reason = pointReason(p);
  const options = relabelOptions({ topic: p.topic, label: p.edit?.from ?? p.label })
    .concat(p.edit ? [p.edit.from] : [])
    .filter((l, i, a) => l !== p.label && a.indexOf(l) === i);
  const note = p.notes[0]?.text;
  const fromReply = replyNote(p);
  const where = p.origin === "client_reply" ? "the reply" : "the request";
  return (
    <li data-point={p.id} data-label={it.label} className={`relative transition-colors duration-150 ease-soft ${selected ? "bg-accent-soft/50" : ""}`}>
      {selected ? <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px] rounded-r bg-accent" /> : null}
      <div className="px-5 py-4">
        <button type="button" aria-pressed={selected} onClick={onSelect} className="group flex w-full flex-col gap-2 rounded-lg text-left sm:flex-row sm:items-start sm:gap-4">
          <LabelTag label={it.label} className="self-start" />
          <span className="min-w-0 flex-1">
            <span className="flex flex-col gap-1 lg:flex-row lg:items-baseline lg:justify-between lg:gap-4">
              <span className="text-[15px] text-ink">
                {p.value}
                {" "}
                <span className="whitespace-nowrap text-[13px] text-ink-3">· {TOPIC_WORDS[p.topic]}</span>
              </span>
              <span className="font-mono text-[13px] text-ink-2 lg:max-w-[48%] lg:text-right">{quote(p.evidence.quote)}</span>
            </span>
            {reason ? <span className="mt-1 block text-[14px] text-ink-2">{reason}</span> : null}
            {note ? <span className="mt-1 block text-[13px] text-ink-3">{note}</span> : null}
            {fromReply ? <span className={`mt-1 block text-[13px] ${p.label === "confirmed" || p.label === "out_of_scope" ? "text-ok-ink" : "text-ink-3"}`}>{fromReply}</span> : null}
            <span className="sr-only">{selected ? `Highlighted in ${where}.` : `Show in ${where} and the actions for this point.`}</span>
          </span>
        </button>
        {p.edit ? (
          <p className="mt-2 text-[13px] text-user-ink">
            <span aria-hidden="true">✎ </span>
            {p.edit.via === "flag" ? "Vague word dismissed by you" : "Label changed by you"} · was {LABELS[p.edit.from].word}
            {p.edit.reason ? ` · “${p.edit.reason}”` : ""}
          </p>
        ) : null}
        {it.label === "unclear" || selected || open ? (
        <div className="mt-2 flex flex-wrap gap-4">
          {it.question ? <RowAction onClick={() => onAsk(it.question as number)}>Asked in question {it.question}</RowAction> : null}
          {options.length > 0 ? (
            <RowAction onClick={() => setOpen(!open)} aria-expanded={open}>
              Change label
            </RowAction>
          ) : null}
        </div>
        ) : null}
        {open ? (
          <ReasonForm<PointLabel>
            title={`Change the label of “${p.value}”`}
            options={options.map((l) => ({ value: l, label: <LabelTag label={l} /> }))}
            reasonRequired
            reasonLabel="Reason, shown with the change"
            validate={reasonProblem}
            submitLabel="Change label"
            onCancel={() => setOpen(false)}
            onSubmit={(r, label) => {
              if (!label) return;
              edit((x) => relabel(x, p.id, label, r));
              setOpen(false);
              announce(`Label changed to ${LABELS[label].word}.`);
            }}
          />
        ) : null}
      </div>
    </li>
  );
}
