import { useEffect, useRef } from "react";
import { ArrowLeft, Eraser, ShieldCheck } from "lucide-react";
import type { Session } from "../useSession";
import { Button } from "./primitives";

/** Mode, as the plan's header shows it: "AI review on · masked" or "Local-only". */
export function ModeBadge({ session }: { session: Session }) {
  const run = session.run;
  if (!run) return null;
  const o = run.outcome;
  let text: string;
  let detail: string;
  if (o.mode === "ai") {
    text = run.masking && run.masking.count > 0 ? "AI review · masked" : "AI review";
    detail = run.masking && run.masking.count > 0 ? run.masking.summary : "Nothing needed hiding before the AI read the request";
  } else if (o.fallback === "local_only") {
    text = "Local-only";
    detail = "Nothing left this device";
  } else {
    text = "Rule-based review";
    detail = "The AI review was unavailable, so the rules reviewed this request";
  }
  return (
    <span title={detail} className="hidden h-7 items-center gap-1.5 rounded-md border border-line bg-raised px-2.5 text-[13px] text-ink-2 md:inline-flex">
      <ShieldCheck aria-hidden="true" size={16} strokeWidth={1.5} className="text-ink-3" />
      {text}
      <span className="sr-only">: {detail}</span>
    </span>
  );
}

export function Header({ session, title, onClearAll }: { session: Session; title: string | null; onClearAll: () => void }) {
  const onReview = session.screen === "review";
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-card/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1480px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        <a href="#main" className="sr-only-focusable rounded bg-card px-2 py-1 text-[14px]">
          Skip to content
        </a>
        <span className="flex items-center gap-2 text-[17px] font-semibold tracking-normal text-ink">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" className="text-ink">
            <rect x="2.75" y="2.75" width="14.5" height="14.5" rx="3.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M6.5 10.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          BriefReady
        </span>
        {onReview && title ? (
          <span className="hidden min-w-0 items-center gap-3 text-[14px] text-ink-2 sm:flex">
            <span aria-hidden="true" className="h-4 w-px bg-line-strong" />
            <span className="truncate">{title}</span>
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          {onReview ? <ModeBadge session={session} /> : null}
          {onReview ? (
            <Button size="sm" variant="quiet" onClick={session.backToPaste}>
              <ArrowLeft aria-hidden="true" size={16} strokeWidth={1.5} />
              <span>Edit request</span>
            </Button>
          ) : session.run ? (
            <Button size="sm" variant="quiet" onClick={session.showReview}>
              Back to review
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" onClick={onClearAll}>
            <Eraser aria-hidden="true" size={16} strokeWidth={1.5} />
            Clear all
          </Button>
        </div>
      </div>
    </header>
  );
}

/** Confirm before removing everything (native modal dialog: focus trap and Escape built in). */
export function ClearAllDialog({ open, onConfirm, onClose }: { open: boolean; onConfirm: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="clear-title"
      aria-describedby="clear-desc"
      className="m-auto w-[min(440px,calc(100vw-32px))] rounded-2xl border border-line bg-card p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.08)] backdrop:bg-black/30"
    >
      <h2 id="clear-title" className="text-[18px] font-medium">
        Clear everything on this device
      </h2>
      <p id="clear-desc" className="mt-2 text-[15px] text-ink-2">
        The pasted request, the review and all your changes are removed from this browser. This cannot be undone.
      </p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="quiet" onClick={onClose} autoFocus>
          Keep my draft
        </Button>
        <Button variant="primary" onClick={onConfirm}>
          Clear all
        </Button>
      </div>
    </dialog>
  );
}
