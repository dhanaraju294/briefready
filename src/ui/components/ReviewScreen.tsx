import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { RevisedPoint } from "../../core/brief/revise";
import type { Session } from "../useSession";
import { sideOf, TYPE_ORDER, TYPE_WORDS, type LabelKey, type SourceSide } from "../view";
import { setUserType } from "../edits";
import { BriefTab, ChecklistTab } from "./BriefTab";
import { CopyBar } from "./CopyBar";
import { Button, Notice, Switch, useAnnounce } from "./primitives";
import { QuestionsTab } from "./QuestionsTab";
import { ReviewTab } from "./ReviewTab";
import { SourcePane } from "./SourcePane";

type Tab = "review" | "brief" | "checklist" | "questions";
const TABS: readonly Tab[] = ["review", "brief", "checklist", "questions"];

export function ReviewScreen({ session, focusOnMount }: { session: Session; focusOnMount: boolean }) {
  const announce = useAnnounce();
  const review = session.revised;
  const run = session.run;
  const [tab, setTab] = useState<Tab>("review");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<LabelKey | "all">("all");
  const [focusQ, setFocusQ] = useState<number | null>(null);
  const [side, setSide] = useState<SourceSide>("request");
  const replyText = session.reply?.text ?? null;
  useEffect(() => {
    if (!replyText) setSide("request");
  }, [replyText]);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ review: null, brief: null, checklist: null, questions: null });
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusOnMount) heading.current?.focus();
  }, [focusOnMount]);

  const select = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      const p = id ? session.revised?.verification.points.find((x) => x.id === id) : undefined;
      if (p && session.reply) setSide(sideOf(p));
    },
    [session.revised, session.reply],
  );
  const clearFocusQ = useCallback(() => setFocusQ(null), []);

  if (!review || !run) return null;
  const selected: RevisedPoint | null = review.verification.points.find((p) => p.id === selectedId) ?? null;
  const qCount = review.questions.questions.length;

  const labelOf = (t: Tab): string => (t === "review" ? "Review" : t === "brief" ? "Brief" : t === "checklist" ? "Checklist" : `Questions · ${qCount}`);

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>): void => {
    const i = TABS.indexOf(tab);
    const next = e.key === "ArrowRight" ? TABS[(i + 1) % TABS.length] : e.key === "ArrowLeft" ? TABS[(i + TABS.length - 1) % TABS.length] : e.key === "Home" ? TABS[0] : e.key === "End" ? TABS[TABS.length - 1] : undefined;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const ask = (n: number): void => {
    setTab("questions");
    setFocusQ(n);
  };

  const selectFromSource = (id: string): void => {
    setSelectedId(id);
    setTab("review");
    setFilter("all");
    const p = review.verification.points.find((x) => x.id === id);
    if (p && replyText) setSide(sideOf(p));
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-point='${id}']`)?.scrollIntoView({ block: "nearest" }));
    if (p) announce(`Selected: ${p.value}.`);
  };

  const toggleLocal = (on: boolean): void => {
    session.setLocalOnly(on);
    void session.review({ keepEdits: true, localOnly: on }).then((ok) => ok && announce(on ? "Reviewed again with rules only. Nothing left your device." : "Reviewed again with the AI."));
  };

  return (
    <div className="mx-auto max-w-[1480px] px-4 py-6 sm:px-6 lg:px-8">
      <h1 ref={heading} tabIndex={-1} className="sr-only">
        Review of the client request
      </h1>

      <div className="mb-5 flex flex-col gap-3">
        {run.outcome.notice ? <Notice tone={run.outcome.fallback === "local_only" ? "info" : "warn"}>{run.outcome.notice}</Notice> : null}
        {review.ignored.length > 0 ? (
          <Notice>
            {review.ignored.length === 1 ? "One of your changes" : `${review.ignored.length} of your changes`} no longer {review.ignored.length === 1 ? "matches" : "match"} this review and {review.ignored.length === 1 ? "is" : "are"} not applied.
          </Notice>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-8">
        <div className="lg:sticky lg:top-[80px] lg:flex lg:max-h-[calc(100vh-104px)] lg:flex-col max-lg:[&>section]:max-h-[52vh]">
          <SourcePane
            text={run.source.text}
            review={review}
            selected={selected}
            onSelect={selectFromSource}
            filter={filter}
            onFilter={(f) => {
              setFilter(f);
              setTab("review");
            }}
            replyText={replyText}
            side={side}
            onSide={setSide}
          />
          <div className="mt-4 hidden rounded-2xl border border-line bg-card px-5 py-4 lg:block">
            <Switch checked={session.localOnly} onChange={toggleLocal} disabled={session.busy} label="Local-only" description={session.busy ? "Reviewing again…" : "Review with rules only. Nothing leaves your device."} />
          </div>
        </div>

        <section aria-label="Review results" className="flex min-w-0 flex-col rounded-2xl border border-line bg-card/60">
          {review.notARequest ? (
            <NotARequest session={session} />
          ) : (
            <>
              <div role="tablist" aria-label="Review sections" className="flex gap-1 overflow-x-auto border-b border-line px-3 pt-2 sm:px-4">
                {TABS.map((t) => (
                  <button
                    key={t}
                    ref={(el) => {
                      tabRefs.current[t] = el;
                    }}
                    role="tab"
                    id={`tab-${t}`}
                    type="button"
                    aria-selected={tab === t}
                    aria-controls={`panel-${t}`}
                    tabIndex={tab === t ? 0 : -1}
                    onClick={() => setTab(t)}
                    onKeyDown={onTabKey}
                    className={`relative h-11 shrink-0 rounded-t-md px-3 text-[14px] whitespace-nowrap transition-colors duration-150 ease-soft ${tab === t ? "font-medium text-ink" : "text-ink-2 hover:text-ink"}`}
                  >
                    {labelOf(t)}
                    {tab === t ? <span aria-hidden="true" className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-accent" /> : null}
                  </button>
                ))}
              </div>
              <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="min-h-[320px] flex-1 px-4 py-6 focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:px-6">
                {tab === "review" ? <ReviewTab review={review} edit={session.edit} selectedId={selectedId} onSelect={select} filter={filter} onFilter={setFilter} onAsk={ask} /> : null}
                {tab === "brief" ? <BriefTab review={review} edit={session.edit} onSelect={selectFromSource} /> : null}
                {tab === "checklist" ? <ChecklistTab review={review} edit={session.edit} /> : null}
                {tab === "questions" ? (
                  <QuestionsTab
                    review={review}
                    edit={session.edit}
                    focus={focusQ}
                    onFocused={clearFocusQ}
                    reply={session.reply}
                    onReply={(t) => {
                      const problem = session.setReply(t);
                      if (!problem) {
                        setSide("reply");
                        announce("Reply matched. Brief, checklist and questions updated.");
                      }
                      return problem;
                    }}
                    onRemoveReply={() => {
                      session.removeReply();
                      announce("Reply removed. The review is back to the request alone.");
                    }}
                  />
                ) : null}
              </div>
              <div className="rounded-b-2xl border-t sm:sticky sm:bottom-0 border-line bg-card/95 px-4 py-3 backdrop-blur-sm sm:px-6">
                <CopyBar review={review} />
              </div>
            </>
          )}
        </section>
      </div>
      <div className="mt-6 rounded-2xl border border-line bg-card px-5 py-4 lg:hidden">
        <Switch checked={session.localOnly} onChange={toggleLocal} disabled={session.busy} label="Local-only" description={session.busy ? "Reviewing again…" : "Review with rules only. Nothing leaves your device."} />
      </div>
    </div>
  );
}

/** "No project request found": the user can still say what it is (I2: the user can change the type). */
function NotARequest({ session }: { session: Session }) {
  const announce = useAnnounce();
  return (
    <div className="flex flex-col items-start gap-4 px-6 py-10">
      <h2 className="text-[18px] font-medium">No project request found</h2>
      <p className="max-w-[34rem] text-[15px] text-ink-2">This message does not ask for any work, so there is nothing to confirm or ask yet. If it is a request, choose what kind and it will be reviewed as one.</p>
      <div className="flex flex-wrap gap-2">
        {TYPE_ORDER.map((t) => (
          <Button
            key={t}
            size="sm"
            onClick={() => {
              session.edit((x) => setUserType(x, t));
              announce(`Reviewing as ${TYPE_WORDS[t]}.`);
            }}
          >
            {TYPE_WORDS[t]}
          </Button>
        ))}
      </div>
      <Button variant="quiet" onClick={session.backToPaste}>
        Edit the request
      </Button>
    </div>
  );
}
