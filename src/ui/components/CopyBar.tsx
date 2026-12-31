import { useEffect, useId, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import type { RevisedReview } from "../../core/brief/revise";
import { COPY_LABELS, formatFor, type CopyFormat, type CopyTarget } from "../../core/export/format";
import { copyMessage, copyText } from "../../state/clipboard";
import { Button, useAnnounce } from "./primitives";

const TARGETS: readonly { target: CopyTarget; label: string }[] = [
  { target: "questions", label: "Copy questions" },
  { target: "brief", label: "Copy brief" },
  { target: "checklist", label: "Copy checklist" },
  { target: "all", label: "Copy all" },
];

/** F9: four copy buttons, plain text for WhatsApp or Markdown for email and docs. */
export function CopyBar({ review }: { review: RevisedReview }) {
  const id = useId();
  const announce = useAnnounce();
  const [format, setFormat] = useState<CopyFormat>("text");
  const [done, setDone] = useState<CopyTarget | null>(null);
  const [manual, setManual] = useState<{ text: string; message: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const copy = (target: CopyTarget): void => {
    const text = formatFor(target, review, format);
    if (!text) {
      announce("Nothing to copy yet.");
      return;
    }
    // Called straight from the click so the browser still counts it as the user's action.
    void copyText(text).then((r) => {
      const message = copyMessage(COPY_LABELS[target], r);
      announce(message);
      if (r.ok) {
        setDone(target);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setDone(null), 2000);
      } else setManual({ text, message });
    });
  };

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div role="radiogroup" aria-label="Copy format" className="inline-flex self-start rounded-lg border border-line bg-raised p-0.5">
        {(["text", "markdown"] as const).map((f) => (
          <label key={f} className={`inline-flex h-8 cursor-pointer items-center whitespace-nowrap rounded-md px-3 text-[13px] transition-colors duration-150 ease-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${format === f ? "bg-card font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-ink-2 hover:text-ink"}`}>
            <input type="radio" name={`${id}-f`} value={f} checked={format === f} onChange={() => setFormat(f)} className="sr-only" />
            {f === "text" ? "Plain text" : "Markdown"}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {TARGETS.map(({ target, label }) => (
          <Button key={target} size="sm" variant={target === "questions" ? "primary" : "secondary"} onClick={() => copy(target)} disabled={target === "questions" && review.questions.questions.length === 0}>
            {done === target ? <Check aria-hidden="true" size={16} strokeWidth={1.75} /> : <Copy aria-hidden="true" size={16} strokeWidth={1.5} />}
            {done === target ? "Copied" : label}
          </Button>
        ))}
      </div>
      {manual ? <ManualCopy text={manual.text} message={manual.message} onClose={() => setManual(null)} /> : null}
    </div>
  );
}

/** When the browser refuses both copy routes: the text, selected, for Ctrl+C. */
function ManualCopy({ text, message, onClose }: { text: string; message: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    area.current?.select();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="manual-h" className="m-auto w-[min(640px,calc(100vw-32px))] rounded-2xl border border-line bg-card p-6 text-ink backdrop:bg-black/30">
      <h2 id="manual-h" className="text-[18px] font-medium">
        Copy by hand
      </h2>
      <p className="mt-1 text-[14px] text-ink-2">{message}</p>
      <textarea ref={area} readOnly value={text} rows={12} aria-label="Text to copy" className="mt-4 w-full rounded-xl border border-line-strong bg-paper p-3 font-mono text-[13px]" />
      <div className="mt-4 flex justify-end">
        <Button variant="primary" onClick={() => ref.current?.close()}>
          Done
        </Button>
      </div>
    </dialog>
  );
}
