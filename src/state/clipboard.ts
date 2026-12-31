/**
 * Copy to clipboard (plan 7.2: "Clipboard API with a fallback").
 *
 * Browsers only allow writes during a user action (transient activation, ~5 s) and in a secure
 * context. So `copyText` calls `navigator.clipboard.writeText` as its very first step, before any
 * await: call it directly from the click handler, never after other async work.
 *
 * When the Clipboard API is missing (http, old browsers) or refuses (a frame without the
 * clipboard-write permission, document not focused), it falls back to a hidden textarea and
 * `document.execCommand("copy")`. That command is deprecated, but it is the only route that still
 * works in those contexts. If both fail the result says so, and the UI selects the text for the
 * user to copy by hand; it never claims a copy that did not happen.
 */

export type CopyResult =
  | { readonly ok: true; readonly method: "clipboard" | "fallback" }
  | { readonly ok: false; readonly reason: "blocked" | "unsupported" };

/** The few DOM pieces the fallback needs, so tests can pass a fake. */
export interface FallbackElement {
  value: string;
  readOnly: boolean;
  /** Styled through the CSSOM, which a strict Content-Security-Policy allows (a style attribute it blocks). */
  readonly style: { cssText: string };
  setAttribute(name: string, value: string): void;
  select(): void;
  setSelectionRange(start: number, end: number): void;
  remove(): void;
}
export interface FallbackDocument {
  createElement(tag: "textarea"): FallbackElement;
  readonly body: { appendChild(el: FallbackElement): unknown } | null;
  execCommand(command: "copy"): boolean;
  readonly activeElement: { focus?: (opts?: { preventScroll?: boolean }) => void } | null;
}
export interface ClipboardEnv {
  readonly clipboard?: { writeText(text: string): Promise<void> } | undefined;
  readonly document?: FallbackDocument | undefined;
}

export function browserClipboardEnv(): ClipboardEnv {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const doc = typeof document === "undefined" ? undefined : document;
  return {
    clipboard: nav?.clipboard && typeof nav.clipboard.writeText === "function" ? nav.clipboard : undefined,
    document: doc as unknown as FallbackDocument | undefined,
  };
}

/** Hidden-textarea copy. Restores the focus it took, so keyboard users stay where they were. */
export function fallbackCopy(text: string, doc: FallbackDocument | undefined): boolean {
  if (!doc?.body) return false;
  const previous = doc.activeElement;
  const el = doc.createElement("textarea");
  el.value = text;
  el.readOnly = true; // no on-screen keyboard on phones
  el.setAttribute("aria-hidden", "true");
  el.setAttribute("tabindex", "-1");
  // Off screen but rendered (display:none cannot be selected); 16px stops iOS zooming in.
  el.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;font-size:16px;";
  doc.body.appendChild(el);
  let ok = false;
  try {
    el.select();
    el.setSelectionRange(0, text.length); // iOS ignores select() alone
    ok = doc.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    el.remove();
    previous?.focus?.({ preventScroll: true });
  }
  return ok;
}

export function copyText(text: string, env: ClipboardEnv = browserClipboardEnv()): Promise<CopyResult> {
  const viaFallback = (): CopyResult => {
    if (!env.document) return { ok: false, reason: "unsupported" };
    return fallbackCopy(text, env.document) ? { ok: true, method: "fallback" } : { ok: false, reason: "blocked" };
  };
  if (!env.clipboard) return Promise.resolve(viaFallback());
  let write: Promise<void>;
  try {
    write = env.clipboard.writeText(text); // synchronous call: keeps the user's click as permission
  } catch {
    return Promise.resolve(viaFallback());
  }
  return write.then(
    (): CopyResult => ({ ok: true, method: "clipboard" }),
    (): CopyResult => viaFallback(),
  );
}

/** Polite live-region text after a copy (plan 6.1: confirmations are announced). */
export function copyMessage(what: string, r: CopyResult): string {
  if (r.ok) return `${what} copied`;
  return r.reason === "unsupported" ? "Copy is not available here. The text is selected: press Ctrl+C or ⌘C." : "Could not copy. The text is selected: press Ctrl+C or ⌘C.";
}
