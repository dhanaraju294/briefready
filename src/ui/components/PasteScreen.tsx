import { useId, useRef } from "react";
import { Loader2 } from "lucide-react";
import { validateRequestText } from "../../core/intake/intake";
import { SAMPLES } from "../samples";
import type { Session } from "../useSession";
import { counterText } from "../view";
import { Button, Notice, Switch } from "./primitives";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/u.test(navigator.platform || navigator.userAgent);

export function PasteScreen({ session, onReviewed }: { session: Session; onReviewed: () => void }) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const counter = counterText(session.text);
  const v = session.text ? validateRequestText(session.text) : null;
  const warnings = v?.ok ? v.warnings.filter((w) => w.code !== "near_limit") : [];
  const error = session.error ?? (v && !v.ok && v.error.code !== "empty" ? v.error.message : null);

  const submit = async (): Promise<void> => {
    if (session.busy) return;
    const ok = await session.review();
    if (ok) onReviewed();
    else box.current?.focus();
  };

  return (
    <div className="mx-auto grid max-w-[1180px] gap-8 px-4 py-8 sm:px-6 md:py-12 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-12 lg:px-8">
      <section aria-labelledby={`${id}-h`} className="min-w-0">
        <h1 id={`${id}-h`} className="text-[28px] leading-tight font-medium text-ink sm:text-[32px]">
          Review a client request
        </h1>
        <p className="mt-3 max-w-[38rem] text-[17px] leading-relaxed text-ink-2">
          Paste one message from a client. You get what they confirmed, what is unclear, what is missing, and up to six questions to send back.
        </p>

        <form
          className="mt-8"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          aria-busy={session.busy}
        >
          <div className="flex items-end justify-between gap-4">
            <label htmlFor={`${id}-t`} className="text-[14px] font-medium text-ink">
              Client request
            </label>
            <span id={`${id}-c`} className={`font-mono text-[12px] tabular-nums ${counter.over ? "text-mis-ink" : counter.near ? "text-unc-ink" : "text-ink-3"}`}>
              <span className="sr-only">Characters used: </span>
              {counter.text}
            </span>
          </div>
          <textarea
            ref={box}
            id={`${id}-t`}
            value={session.text}
            onChange={(e) => session.setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void submit();
              }
            }}
            aria-describedby={`${id}-c${error ? ` ${id}-e` : ""}${warnings.length ? ` ${id}-w` : ""}`}
            aria-invalid={error ? true : undefined}
            placeholder="Hi! We need a website for our shop…"
            spellCheck={false}
            className={`mt-2 block min-h-[280px] w-full resize-y rounded-2xl border bg-paper px-5 py-4 font-serif text-[17px] leading-[1.7] text-ink shadow-[0_1px_2px_rgba(0,0,0,0.04)] placeholder:text-ink-3 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${error ? "border-mis-ink/50" : "border-line-strong"}`}
          />
          {error ? (
            <p id={`${id}-e`} role="alert" className="mt-2 text-[14px] text-mis-ink">
              {error}
            </p>
          ) : null}
          {warnings.length ? (
            <p id={`${id}-w`} className="mt-2 text-[14px] text-unc-ink">
              {warnings.map((w) => w.message).join(" ")}
            </p>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button type="submit" variant="primary" size="lg" disabled={session.busy || !v?.ok}>
              {session.busy ? <Loader2 aria-hidden="true" size={18} strokeWidth={1.75} className="animate-spin" /> : null}
              {session.busy ? "Reviewing" : "Review request"}
            </Button>
            {session.busy ? (
              <Button variant="quiet" onClick={session.cancel}>
                Cancel
              </Button>
            ) : (
              <span className="hidden items-center gap-1 text-[13px] text-ink-3 sm:inline-flex">
                <kbd className="rounded border border-line-strong bg-card px-1.5 font-mono text-[12px]">{isMac ? "⌘" : "Ctrl"}</kbd>
                <kbd className="rounded border border-line-strong bg-card px-1.5 font-mono text-[12px]">Enter</kbd>
              </span>
            )}
            {session.busy ? (
              <span role="status" className="text-[14px] text-ink-2">
                Reading the request. This takes a few seconds.
              </span>
            ) : null}
          </div>
        </form>
      </section>

      <aside className="flex flex-col gap-8 lg:pt-[92px]" aria-label="Samples and privacy">
        <section aria-labelledby={`${id}-s`}>
          <h2 id={`${id}-s`} className="text-[14px] font-medium text-ink">
            Try a sample
          </h2>
          <ul className="mt-3 flex flex-col gap-2">
            {SAMPLES.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => {
                    session.setText(s.text);
                    box.current?.focus();
                  }}
                  className="block w-full rounded-xl border border-line bg-card px-4 py-3 text-left transition-colors duration-150 ease-soft hover:border-line-strong hover:bg-raised"
                >
                  <span className="block text-[14px] font-medium text-ink">{s.title}</span>
                  <span className="mt-0.5 line-clamp-2 font-serif text-[14px] text-ink-2">{s.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby={`${id}-p`} className="rounded-2xl border border-line bg-card p-5">
          <h2 id={`${id}-p`} className="text-[14px] font-medium text-ink">
            Privacy
          </h2>
          <ul className="mt-3 flex flex-col gap-2 text-[14px] text-ink-2">
            <li>Phone numbers, emails and keys are hidden before the AI reads the request.</li>
            <li>Nothing is kept on a server. Your draft stays in this browser until you clear it.</li>
          </ul>
          <div className="mt-5 border-t border-line pt-5">
            <Switch checked={session.localOnly} onChange={session.setLocalOnly} label="Local-only" description="Review with rules only. Nothing leaves your device." />
          </div>
        </section>
        {!session.storageAvailable ? <Notice tone="warn">Drafts cannot be saved in this browser. Copy what you need before closing.</Notice> : null}
      </aside>
    </div>
  );
}
