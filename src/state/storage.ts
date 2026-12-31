/**
 * Draft storage in the browser (plan F11, 7.3: "localStorage · Draft only, stays on device";
 * 9: "No account, no database. Visible Clear all").
 *
 * - One key per app version, all under one prefix so Clear all removes everything we ever wrote.
 * - Storage can be missing or throw (private mode, blocked cookies, quota): every call is guarded
 *   and reports what happened; the app keeps working without saving.
 * - A stored value that is unreadable, from another version, expired or altered is removed on load
 *   and reported once, so it cannot break the page again.
 * - Other tabs: the `storage` event tells this tab when a draft was saved or cleared elsewhere.
 */
import { parseDraft, serializeDraft, type Draft, type DraftProblem } from "./draft";

export const STORAGE_PREFIX = "briefready:";
export const DRAFT_KEY = `${STORAGE_PREFIX}draft:v1`;

/** The subset of the Web Storage interface we use (tests pass an in-memory one). */
export type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/**
 * `window.localStorage`, or null when the browser will not let us use it. Reading the property
 * itself can throw (SecurityError), and Safari private mode used to throw on the first write.
 */
export function browserStorage(): KeyValueStorage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const s = window.localStorage;
    const probe = `${STORAGE_PREFIX}probe`;
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export type LoadResult =
  | { readonly status: "none" }
  | { readonly status: "restored"; readonly draft: Draft; readonly editsDropped: boolean }
  | { readonly status: "discarded"; readonly problem: DraftProblem | "unavailable" };

export type SaveResult = { readonly ok: true; readonly bytes: number } | { readonly ok: false; readonly reason: "quota" | "unavailable" };

function isQuota(e: unknown): boolean {
  if (!(e instanceof Error) && !(typeof e === "object" && e !== null)) return false;
  const { name, code } = e as { name?: unknown; code?: unknown };
  // Chrome/Safari "QuotaExceededError" (22), old Firefox "NS_ERROR_DOM_QUOTA_REACHED" (1014).
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || code === 22 || code === 1014;
}

export interface DraftStore {
  readonly available: boolean;
  load(now?: Date): LoadResult;
  save(draft: Draft): SaveResult;
  /** Remove everything this app stored on the device. Returns how many keys were removed. */
  clearAll(): number;
}

export function createDraftStore(storage: KeyValueStorage | null): DraftStore {
  const remove = (key: string): void => {
    try {
      storage?.removeItem(key);
    } catch {
      /* nothing more we can do */
    }
  };

  return {
    available: storage !== null,

    load(now = new Date()) {
      if (!storage) return { status: "none" };
      let raw: string | null;
      try {
        raw = storage.getItem(DRAFT_KEY);
      } catch {
        return { status: "discarded", problem: "unavailable" };
      }
      const parsed = parseDraft(raw, now);
      if (parsed === null) return { status: "none" };
      if (!parsed.ok) {
        remove(DRAFT_KEY);
        return { status: "discarded", problem: parsed.problem };
      }
      return { status: "restored", draft: parsed.draft, editsDropped: parsed.editsDropped };
    },

    save(draft) {
      if (!storage) return { ok: false, reason: "unavailable" };
      const value = serializeDraft(draft);
      try {
        storage.setItem(DRAFT_KEY, value);
        return { ok: true, bytes: value.length * 2 };
      } catch (e) {
        return { ok: false, reason: isQuota(e) ? "quota" : "unavailable" };
      }
    },

    clearAll() {
      if (!storage) return 0;
      const keys: string[] = [];
      try {
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (k !== null && k.startsWith(STORAGE_PREFIX)) keys.push(k);
        }
      } catch {
        keys.push(DRAFT_KEY);
      }
      keys.forEach(remove);
      return keys.length;
    },
  };
}

/** Calls back when another tab saved or cleared the draft. Returns the unsubscribe function. */
export function onDraftChangedElsewhere(
  target: Pick<Window, "addEventListener" | "removeEventListener">,
  callback: (change: "saved" | "cleared") => void,
): () => void {
  const handler = (e: StorageEvent): void => {
    // key null = localStorage.clear() in another tab
    if (e.key === null) callback("cleared");
    else if (e.key === DRAFT_KEY) callback(e.newValue === null ? "cleared" : "saved");
  };
  target.addEventListener("storage", handler);
  return () => target.removeEventListener("storage", handler);
}

/* ------------------------------------------------------------------ autosave */

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export interface Autosave {
  /** Ask for a save; repeated calls within `delayMs` collapse into one write. */
  schedule(draft: Draft): void;
  /** Write a pending draft now (call on `pagehide` and before Clear all). */
  flush(): SaveResult | null;
  /** Drop a pending draft without writing it (Clear all, start over). */
  cancel(): void;
}

export const AUTOSAVE_DELAY_MS = 600;

export function createAutosave(
  store: DraftStore,
  onResult: (r: SaveResult) => void = () => {},
  delayMs: number = AUTOSAVE_DELAY_MS,
  timers: Timers = { setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>) },
): Autosave {
  let pending: Draft | null = null;
  let timer: unknown = null;
  const write = (): SaveResult | null => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    if (!pending) return null;
    const r = store.save(pending);
    pending = null;
    onResult(r);
    return r;
  };
  return {
    schedule(draft) {
      pending = draft;
      if (timer !== null) timers.clearTimeout(timer);
      timer = timers.setTimeout(write, delayMs);
    },
    flush: write,
    cancel() {
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}

/** One-line notices for the UI (abstract wording: what happened, not how). */
export const DRAFT_NOTICES = {
  restored: "Your last draft was restored from this device.",
  editsDropped: "Your last draft was restored, but some of your changes could not be kept.",
  discarded: "A saved draft could not be opened and was removed.",
  expired: "Your last draft was older than 30 days and was removed.",
  quota: "This draft could not be saved on this device. Copy what you need before closing.",
  unavailable: "Drafts cannot be saved in this browser. Copy what you need before closing.",
  cleared: "Everything was cleared from this device.",
  clearedElsewhere: "This draft was cleared in another tab.",
} as const;

export function loadNotice(r: LoadResult): string | null {
  if (r.status === "none") return null;
  if (r.status === "restored") return r.editsDropped ? DRAFT_NOTICES.editsDropped : DRAFT_NOTICES.restored;
  if (r.problem === "expired") return DRAFT_NOTICES.expired;
  if (r.problem === "unavailable") return DRAFT_NOTICES.unavailable;
  return DRAFT_NOTICES.discarded;
}
