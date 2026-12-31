import { Undo2 } from "lucide-react";
import { LIST_SUFFIX, type BriefLine } from "../../core/brief/brief";
import type { ReviewEdits, RevisedReview } from "../../core/brief/revise";
import { addBriefLine, addChecklistRow, removeBriefLine, removeChecklistRow, setAddedBriefLine, setAddedChecklistRow, setBriefLine, setChecklistRow, undoChange } from "../edits";
import { AddLine, InlineEdit, RowAction, Tbc, useAnnounce, UserTag } from "./primitives";

interface Props {
  readonly review: RevisedReview;
  readonly edit: (u: (e: ReviewEdits) => ReviewEdits) => void;
  readonly onSelect: (pointId: string) => void;
}

/** The reply quote is shown only when the line reads differently (“By 15 January” ← “That is the live date”). */
const sameWords = (a: string, b: string): boolean => {
  const n = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return n(a) === n(b);
};

function LineView({ line, list, onSelect }: { line: BriefLine; list: boolean; onSelect: (id: string) => void }) {
  const pid = line.pointIds[0];
  const body = (
    <>
      {list ? line.text.replace(LIST_SUFFIX, "") : line.text}
      {line.note ? <span className="text-ink-3"> ({line.note})</span> : null}
    </>
  );
  return (
    <span className="inline">
      {pid && (line.provenance === "client" || line.provenance === "reply") ? (
        <button type="button" onClick={() => onSelect(pid)} className="rounded text-left text-[15px] text-ink decoration-line-strong underline-offset-4 hover:underline" title={line.spans.length === 0 ? "Show in the reply" : "Show in the request"}>
          {body}
        </button>
      ) : (
        <span className="text-[15px] text-ink">{body}</span>
      )}
      {line.provenance !== "client" ? (
        <span className="ml-2">
          <UserTag kind={line.provenance} />
        </span>
      ) : null}
      {line.reason ? <span className="ml-2 text-[13px] text-user-ink">✎ label changed by you · “{line.reason}”</span> : null}
      {line.reply && line.provenance !== "edited" && !sameWords(line.reply.quote, line.text) ? <span className="mt-0.5 block font-mono text-[13px] text-ink-3">client reply: “{line.reply.quote}”</span> : null}
    </span>
  );
}

/** F7: the draft brief. Confirmed details only; everything else says To be confirmed. */
export function BriefTab({ review, edit, onSelect }: Props) {
  const announce = useAnnounce();
  const b = review.brief;
  if (!b) return null;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="text-[18px] font-medium">{b.title}</h3>
        <p className="mt-1 text-[14px] text-ink-2">
          <span className="font-medium text-ink">{b.status}</span> · {b.subtitle}
        </p>
        <p className="mt-1 text-[13px] text-ink-3">Editing or copying is not approval. Your changes are tagged ✎ and keep the tag when copied.</p>
      </div>
      <dl className="divide-y divide-line rounded-2xl border border-line bg-card">
        {b.fields.map((f) => (
          <div key={f.id} className="group/row grid gap-1 px-5 py-3 sm:grid-cols-[176px_minmax(0,1fr)] sm:gap-6">
            <dt className="pt-1 text-[14px] text-ink-2">{f.label}</dt>
            <dd className="flex min-w-0 flex-col gap-1">
              {f.state === "excluded" && f.lines.length === 0 ? <span className="pt-1 text-[15px] text-ink-2">Not included</span> : null}
              {f.state === "tbc" ? (
                <span className="pt-1 text-[15px]">
                  <Tbc />
                  {f.hints.length > 0 ? (
                    <span className="text-[14px] text-ink-2">
                      {" "}
                      · client wrote{" "}
                      {f.hints.map((h, i) => (
                        <span key={h.pointId + i}>
                          {i > 0 ? ", " : ""}
                          <button type="button" onClick={() => onSelect(h.pointId)} className="rounded font-mono text-[13px] text-ink decoration-line-strong underline-offset-4 hover:underline">
                            {h.quote}
                          </button>
                        </span>
                      ))}
                    </span>
                  ) : null}
                </span>
              ) : null}
              {f.lines.map((l) => (
                <div key={l.id} className="flex flex-col">
                  <InlineEdit
                    value={l.text}
                    label={`Edit ${f.label}`}
                    onSave={(t) => {
                      edit((x) => (l.provenance === "added" ? setAddedBriefLine(x, l.id, t) : setBriefLine(x, l.id, t)));
                      announce(t.trim() ? `${f.label} updated. Tagged edited by you.` : `${f.label} line removed.`);
                    }}
                    onRemove={() => {
                      edit((x) => (l.provenance === "added" ? setAddedBriefLine(x, l.id, "") : removeBriefLine(x, l.id)));
                      announce(`${f.label} line removed.`);
                    }}
                  >
                    <LineView line={l} list={f.list} onSelect={onSelect} />
                  </InlineEdit>
                  {l.provenance === "edited" ? (
                    <RowAction className="self-start" onClick={() => edit((x) => undoChange(x, { kind: "brief_edited", id: l.id }))}>
                      <Undo2 aria-hidden="true" size={14} strokeWidth={1.5} />
                      Restore the client's words
                    </RowAction>
                  ) : null}
                </div>
              ))}
              {f.missingParts.map((p) => (
                <span key={p.id} className="text-[14px] text-ink-2">
                  {p.label}: <Tbc />
                </span>
              ))}
              <div className={f.state === "filled" ? "reveal pt-1" : "pt-1"}>
                <AddLine
                  label={f.state === "filled" ? `Add to ${f.label}` : `Fill in ${f.label}`}
                  placeholder="What you know, in your words"
                  onAdd={(t) => {
                    edit((x) => addBriefLine(x, f.id, t));
                    announce(`Added to ${f.label}. Tagged added by you.`);
                  }}
                />
              </div>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const ROW_STATE: Record<"confirmed" | "tbc" | "user", { symbol: string; word: string; cls: string }> = {
  confirmed: { symbol: "✓", word: "Confirmed", cls: "text-ok-ink" },
  tbc: { symbol: "○", word: "To be confirmed", cls: "text-mis-ink" },
  user: { symbol: "✎", word: "Yours", cls: "text-user-ink" },
};

/** F7: the deliverables checklist, built from the brief. */
export function ChecklistTab({ review, edit }: Omit<Props, "onSelect">) {
  const announce = useAnnounce();
  const c = review.checklist;
  if (!c) return null;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="text-[18px] font-medium">{c.title}</h3>
        <p className="mt-1 text-[13px] text-ink-3">Built from the brief. Rows the client has not settled say To be confirmed.</p>
      </div>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
        {c.rows.map((row) => {
          const open = row.missingParts ?? [];
          // A row settled only in part says so: the status never claims more than the row does.
          const st = row.state === "confirmed" && open.length > 0 ? { ...ROW_STATE.confirmed, word: "Confirmed in part" } : ROW_STATE[row.state];
          const value = row.lines.length > 1 || open.length > 0 ? row.lines.map((l) => l.text).join("; ") : null;
          return (
            <li key={row.id} className="group/row grid grid-cols-[132px_minmax(0,1fr)] items-start gap-4 px-5 py-3 max-sm:grid-cols-1 max-sm:gap-1">
              <span className={`pt-1 text-[13px] ${st.cls}`}>
                <span aria-hidden="true" className="font-mono">
                  {st.symbol}
                </span>{" "}
                {st.word}
              </span>
              <InlineEdit
                value={row.label}
                label="Edit checklist row"
                onSave={(t) => {
                  edit((x) => (row.provenance === "added" ? setAddedChecklistRow(x, row.id, t) : setChecklistRow(x, row.id, t)));
                  announce(t.trim() ? "Checklist row updated." : "Checklist row removed.");
                }}
                onRemove={() => {
                  edit((x) => (row.provenance === "added" ? setAddedChecklistRow(x, row.id, "") : removeChecklistRow(x, row.id)));
                  announce("Checklist row removed.");
                }}
              >
                <span className="text-[15px] text-ink">{row.label}</span>
                {value ? <span className="text-[14px] text-ink-2">: {value}</span> : null}
                {open.map((p) => (
                  <span key={p.id} className="text-[14px] text-ink-2">
                    ; {p.label}: <Tbc />
                  </span>
                ))}
                {row.provenance !== "client" ? (
                  <span className="ml-2">
                    <UserTag kind={row.provenance} />
                  </span>
                ) : null}
              </InlineEdit>
            </li>
          );
        })}
        <li className="px-5 py-3">
          <AddLine
            label="Add a deliverable"
            placeholder="For example: Google Business profile"
            onAdd={(t) => {
              edit((x) => addChecklistRow(x, t));
              announce("Checklist row added. Tagged added by you.");
            }}
          />
        </li>
      </ul>
    </div>
  );
}
