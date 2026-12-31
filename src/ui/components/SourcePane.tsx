import { useEffect, useMemo, useRef } from "react";
import { CheckCircle2 } from "lucide-react";
import type { RevisedPoint, RevisedReview } from "../../core/brief/revise";
import { LABEL_ORDER, LABELS, labelCounts, matchText, sideOf, sourcePieces, type LabelKey, type SourceSide } from "../view";

const COUNT_CLASS: Record<LabelKey, string> = {
  confirmed: "bg-ok-bg text-ok-ink",
  unclear: "bg-unc-bg text-unc-ink",
  missing: "bg-mis-bg text-mis-ink",
  out_of_scope: "bg-out-bg text-out-ink",
};

interface Props {
  readonly text: string;
  readonly review: RevisedReview;
  readonly selected: RevisedPoint | null;
  readonly onSelect: (pointId: string) => void;
  readonly filter: LabelKey | "all";
  readonly onFilter: (f: LabelKey | "all") => void;
  /** The client's reply, when one was pasted: the pane can show either text. */
  readonly replyText?: string | null;
  readonly side?: SourceSide;
  readonly onSide?: (s: SourceSide) => void;
}

const SIDES: readonly { id: SourceSide; label: string }[] = [
  { id: "request", label: "Request" },
  { id: "reply", label: "Client reply" },
];

/** F2: the client's original wording, pinned beside the review. Rendered as text nodes only. */
export function SourcePane({ text, review, selected, onSelect, filter, onFilter, replyText = null, side = "request", onSide }: Props) {
  const showing: SourceSide = replyText ? side : "request";
  const shownText = showing === "reply" && replyText ? replyText : text;
  const pieces = useMemo(() => sourcePieces(shownText, review, selected?.id ?? null, showing), [shownText, review, selected, showing]);
  const selectedHere = selected && (sideOf(selected) === showing || (showing === "reply" && selected.reply)) ? selected : null;
  const counts = labelCounts(review);
  const pane = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selected) return;
    const el = pane.current?.querySelector<HTMLElement>("[data-selected='true']");
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [selected, showing]);

  return (
    <section aria-labelledby="source-h" className="flex min-h-0 flex-col rounded-2xl border border-line bg-paper shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <div className="flex min-h-[28px] flex-wrap items-center justify-between gap-3 px-5 pt-4 sm:px-6">
        {replyText && onSide ? (
          <div role="group" aria-label="Text shown" className="inline-flex rounded-lg bg-raised p-0.5">
            {SIDES.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={showing === s.id}
                onClick={() => onSide(s.id)}
                className={`h-7 rounded-md px-2.5 text-[13px] transition-colors duration-150 ease-soft ${showing === s.id ? "bg-card font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-ink-2 hover:text-ink"}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        ) : null}
        <h2 id="source-h" className={replyText && onSide ? "sr-only" : "text-[13px] font-medium text-ink-2"}>
          {showing === "reply" ? "Client reply · original wording" : "Client request · original wording"}
        </h2>
        {selectedHere ? (
          <span className="inline-flex items-center gap-1 text-[13px] text-ok-ink">
            <CheckCircle2 aria-hidden="true" size={16} strokeWidth={1.5} />
            {matchText(selectedHere)}
          </span>
        ) : null}
      </div>
      <div ref={pane} tabIndex={0} role="region" aria-label={showing === "reply" ? "Client reply text" : "Client request text"} className="min-h-0 flex-1 overflow-auto px-5 pt-3 pb-5 focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:px-6">
        <p className="font-serif text-[17px] leading-[1.85] break-words whitespace-pre-wrap text-ink">
          {pieces.map((p) =>
            p.kind === null ? (
              <span key={p.start}>{p.text}</span>
            ) : (
              <mark
                key={p.start}
                data-selected={p.selected ? "true" : undefined}
                onClick={p.pointIds[0] ? () => onSelect(p.pointIds[0] as string) : undefined}
                className={`mk mk-${p.kind} text-ink ${p.selected ? "mk-selected" : ""} ${p.pointIds.length ? "cursor-pointer" : ""}`}
              >
                {p.text}
              </mark>
            ),
          )}
        </p>
      </div>
      <div className="border-t border-line px-5 py-4 sm:px-6">
        <div role="group" aria-label="Show in the review" className="flex flex-wrap gap-2">
          {LABEL_ORDER.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={filter === l}
              onClick={() => onFilter(filter === l ? "all" : l)}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium transition-[box-shadow,opacity] duration-150 ease-soft ${COUNT_CLASS[l]} ${filter === l ? "shadow-[inset_0_0_0_1.5px_currentColor]" : filter !== "all" ? "opacity-70 hover:opacity-100" : ""}`}
            >
              <span className="tabular-nums">{counts[l]}</span> {LABELS[l].word}
            </button>
          ))}
        </div>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-3">
          <span>
            <span className="mk mk-confirmed text-ink-2">solid</span> confirmed
          </span>
          <span>
            <span className="mk mk-unclear text-ink-2">dotted</span> unclear or vague
          </span>
          <span>
            <span className="mk mk-out_of_scope text-ink-2">dashed</span> out of scope
          </span>
          <span>
            <span className="mk mk-trigger text-ink-2">wavy</span> words that changed a label
          </span>
        </p>
      </div>
    </section>
  );
}
