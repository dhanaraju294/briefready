/**
 * One review session: the pasted text, the review run, the user's edits, and the draft that keeps
 * them on this device (F11). The review itself is derived (`reviseReview`) on every change.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReviewOutcome } from "../core/ai/assemble";
import { reviseReview, type ReviewEdits, type RevisedReview } from "../core/brief/revise";
import type { ModelReview } from "../core/contracts";
import { createSource, validateRequestText } from "../core/intake/intake";
import type { SourceAnalysis } from "../core/verify/verify";
import { runReview } from "../service/review";
import { makeDraft, rebuildDraft, withEdits, type Draft } from "../state/draft";
import { browserStorage, createAutosave, createDraftStore, DRAFT_NOTICES, loadNotice, onDraftChangedElsewhere } from "../state/storage";

export interface Run {
  readonly source: { readonly id: string; readonly text: string; readonly createdAt: string };
  readonly analysis: SourceAnalysis;
  readonly outcome: ReviewOutcome;
  readonly masking: { readonly summary: string; readonly count: number } | null;
  readonly modelReview: ModelReview | null;
}

export type Screen = "paste" | "review";

export interface Session {
  readonly screen: Screen;
  readonly text: string;
  readonly localOnly: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  readonly run: Run | null;
  readonly edits: ReviewEdits;
  readonly revised: RevisedReview | null;
  readonly storageAvailable: boolean;
  setText(text: string): void;
  setLocalOnly(on: boolean): void;
  review(opts?: { readonly keepEdits?: boolean; readonly localOnly?: boolean }): Promise<boolean>;
  cancel(): void;
  edit(update: (e: ReviewEdits) => ReviewEdits): void;
  backToPaste(): void;
  showReview(): void;
  clearAll(): void;
  dismissNotice(): void;
}

export function useSession(): Session {
  const store = useMemo(() => createDraftStore(browserStorage()), []);
  const [screen, setScreen] = useState<Screen>("paste");
  const [text, setTextState] = useState("");
  const [localOnly, setLocalOnlyState] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [edits, setEdits] = useState<ReviewEdits>({});
  const draft = useRef<Draft | null>(null);
  const abort = useRef<AbortController | null>(null);

  const autosave = useMemo(
    () =>
      createAutosave(store, (r) => {
        if (!r.ok) setNotice(DRAFT_NOTICES[r.reason]);
      }),
    [store],
  );

  /* restore the last draft once */
  useEffect(() => {
    const loaded = store.load();
    setNotice(loadNotice(loaded));
    if (loaded.status !== "restored") return;
    const d = loaded.draft;
    const rebuilt = rebuildDraft(d);
    draft.current = d;
    setTextState(d.source.text);
    setLocalOnlyState(d.review.mode === "rules" && d.review.fallback === "local_only");
    setRun({ source: d.source, analysis: rebuilt.analysis, outcome: rebuilt.outcome, masking: d.masking, modelReview: d.review.mode === "ai" ? d.review.review : null });
    setEdits(d.edits);
    setScreen("review");
  }, [store]);

  /* save edits (debounced), flush when the page is hidden */
  useEffect(() => {
    if (!draft.current) return;
    draft.current = withEdits(draft.current, edits);
    autosave.schedule(draft.current);
  }, [edits, autosave]);

  useEffect(() => {
    const flush = (): void => void autosave.flush();
    window.addEventListener("pagehide", flush);
    const off = onDraftChangedElsewhere(window, (change) => {
      if (change !== "cleared") return;
      autosave.cancel();
      draft.current = null;
      setRun(null);
      setEdits({});
      setScreen("paste");
      setNotice(DRAFT_NOTICES.clearedElsewhere);
    });
    return () => {
      window.removeEventListener("pagehide", flush);
      off();
    };
  }, [autosave]);

  const revised = useMemo(() => (run ? reviseReview({ analysis: run.analysis, outcome: run.outcome }, edits) : null), [run, edits]);

  const setText = useCallback((t: string) => {
    setTextState(t);
    setError(null);
  }, []);

  const review = useCallback(
    async (opts: { readonly keepEdits?: boolean; readonly localOnly?: boolean } = {}): Promise<boolean> => {
      const useLocal = opts.localOnly ?? localOnly;
      const intake = createSource(text);
      if (!intake.ok) {
        setError(intake.error.message);
        return false;
      }
      abort.current?.abort();
      const ctl = new AbortController();
      abort.current = ctl;
      setBusy(true);
      setError(null);
      const keep = opts.keepEdits ? edits : {};
      try {
        const r = await runReview(intake.source, { localOnly: useLocal, signal: ctl.signal, ...(keep.userType ? { userType: keep.userType } : {}) });
        if (ctl.signal.aborted) return false;
        const next: Run = { source: { id: intake.source.id, text: intake.source.text, createdAt: intake.source.createdAt }, analysis: r.analysis, outcome: r.outcome, masking: r.masking, modelReview: r.modelReview };
        autosave.cancel();
        const d = makeDraft({ source: next.source, outcome: r.outcome, modelReview: r.modelReview, masking: r.masking, edits: keep });
        draft.current = d;
        const saved = store.save(d);
        setNotice(saved.ok ? null : DRAFT_NOTICES[saved.reason]);
        setRun(next);
        setEdits(keep);
        setScreen("review");
        return true;
      } catch {
        if (!ctl.signal.aborted) setError("Something went wrong while reviewing. Try again.");
        return false;
      } finally {
        if (abort.current === ctl) {
          abort.current = null;
          setBusy(false);
        }
      }
    },
    [text, localOnly, edits, store, autosave],
  );

  const cancel = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setBusy(false);
  }, []);

  const edit = useCallback((update: (e: ReviewEdits) => ReviewEdits) => setEdits((e) => update(e)), []);

  const clearAll = useCallback(() => {
    abort.current?.abort();
    autosave.cancel();
    store.clearAll();
    draft.current = null;
    setRun(null);
    setEdits({});
    setTextState("");
    setError(null);
    setBusy(false);
    setScreen("paste");
    setNotice(DRAFT_NOTICES.cleared);
  }, [store, autosave]);

  return {
    screen,
    text,
    localOnly,
    busy,
    error,
    notice,
    run,
    edits,
    revised,
    storageAvailable: store.available,
    setText,
    setLocalOnly: setLocalOnlyState,
    review,
    cancel,
    edit,
    backToPaste: () => setScreen("paste"),
    showReview: () => run && setScreen("review"),
    clearAll,
    dismissNotice: () => setNotice(null),
  };
}

export { validateRequestText };
