/**
 * Multi-word phrase matcher over tokens (a token trie, like spaCy's PhraseMatcher).
 *
 * Pattern syntax: words separated by spaces, matched case-insensitively on whole tokens.
 *   {num}  any number token: 30k, 2.5, 8,000, fifty
 *   {any}  any single word
 *   ,  .   punctuation can be written as its own token: "no ,"
 * Hyphens inside words are ignored on both sides: "user-friendly" = "user friendly".
 *
 * Overlaps are resolved the way ConText implementations do (medspaCy's
 * prune_on_modifier_overlap): the longest match wins, so "no later than" beats "no" and
 * "if possible" beats "if". Ties go to the higher priority, then to the earlier match.
 * Exception patterns take part in that contest and are then removed: they exist only to
 * swallow false alarms ("all the best", "best before", "let me know if").
 */
import { tokenize, type Token } from "./tokens";

type Step = { readonly kind: "lit"; readonly value: string } | { readonly kind: "num" } | { readonly kind: "any" };

export interface Match<T> {
  /** Token index range [first, last). */
  readonly first: number;
  readonly last: number;
  readonly start: number;
  readonly end: number;
  readonly payload: T;
}

interface Node<T> {
  readonly next: Map<string, Node<T>>;
  readonly payloads: T[];
}

const NUM = "\u0000num";
const ANY = "\u0000any";

function newNode<T>(): Node<T> {
  return { next: new Map(), payloads: [] };
}

/** Turn a pattern string into match steps. */
export function compilePattern(pattern: string): Step[] {
  const steps: Step[] = [];
  for (const chunk of pattern.trim().split(/\s+/u)) {
    if (chunk === "{num}") steps.push({ kind: "num" });
    else if (chunk === "{any}") steps.push({ kind: "any" });
    else for (const t of tokenize(chunk)) steps.push({ kind: "lit", value: t.norm });
  }
  return steps;
}

export interface MatcherOptions<T> {
  /** Higher wins when two matches have the same length. */
  readonly priority?: (payload: T) => number;
  /** Matches whose payload is an exception are used to resolve overlaps, then dropped. */
  readonly isException?: (payload: T) => boolean;
}

export class PhraseMatcher<T> {
  private readonly root: Node<T> = newNode<T>();
  private readonly priority: (p: T) => number;
  private readonly isException: (p: T) => boolean;
  private size = 0;

  constructor(options: MatcherOptions<T> = {}) {
    this.priority = options.priority ?? (() => 0);
    this.isException = options.isException ?? (() => false);
  }

  get patternCount(): number {
    return this.size;
  }

  add(pattern: string, payload: T): void {
    const steps = compilePattern(pattern);
    if (steps.length === 0) throw new Error(`Empty pattern: "${pattern}"`);
    if (steps.every((s) => s.kind !== "lit")) throw new Error(`Pattern needs at least one word: "${pattern}"`);
    let node = this.root;
    for (const s of steps) {
      const key = s.kind === "lit" ? s.value : s.kind === "num" ? NUM : ANY;
      let child = node.next.get(key);
      if (!child) {
        child = newNode<T>();
        node.next.set(key, child);
      }
      node = child;
    }
    node.payloads.push(payload);
    this.size++;
  }

  /** Every match at every position, before overlap resolution. */
  allMatches(tokens: readonly Token[]): Match<T>[] {
    const out: Match<T>[] = [];
    const walk = (node: Node<T>, first: number, i: number): void => {
      if (node.payloads.length > 0 && i > first) {
        for (const payload of node.payloads) {
          out.push({ first, last: i, start: (tokens[first] as Token).start, end: (tokens[i - 1] as Token).end, payload });
        }
      }
      const tok = tokens[i];
      if (!tok || (i > first && tok.newlineBefore)) return;
      const lit = node.next.get(tok.norm);
      if (lit) walk(lit, first, i + 1);
      if (tok.isNumber) {
        const num = node.next.get(NUM);
        if (num) walk(num, first, i + 1);
      }
      if (tok.isWord) {
        const any = node.next.get(ANY);
        if (any) walk(any, first, i + 1);
      }
    };
    for (let i = 0; i < tokens.length; i++) walk(this.root, i, i);
    return out;
  }

  /** Non-overlapping matches: longest first, exceptions removed, in text order. */
  match(tokens: readonly Token[]): Match<T>[] {
    const all = this.allMatches(tokens);
    all.sort(
      (a, b) =>
        b.last - b.first - (a.last - a.first) ||
        b.end - b.start - (a.end - a.start) ||
        this.priority(b.payload) - this.priority(a.payload) ||
        a.first - b.first,
    );
    const taken = new Uint8Array(tokens.length);
    const kept: Match<T>[] = [];
    for (const m of all) {
      let free = true;
      for (let k = m.first; k < m.last; k++) if (taken[k]) free = false;
      if (!free) continue;
      for (let k = m.first; k < m.last; k++) taken[k] = 1;
      kept.push(m);
    }
    return kept.filter((m) => !this.isException(m.payload)).sort((a, b) => a.first - b.first);
  }
}
