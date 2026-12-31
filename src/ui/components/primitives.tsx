import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Check, Pencil, Trash2, X } from "lucide-react";
import { LABELS, type LabelKey } from "../view";

/* ------------------------------------------------------------------ announcements */

const AnnounceContext = createContext<(message: string) => void>(() => {});

/** Polite live region (plan 6.1: copy confirmations and label changes are announced). */
export function Announcer({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; n: number }>({ text: "", n: 0 });
  const announce = useCallback((text: string) => setMsg((m) => ({ text, n: m.n + 1 })), []);
  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      {/* Two regions, alternating, so the same message twice is still read out. */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {msg.n % 2 === 1 ? msg.text : ""}
      </div>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {msg.n % 2 === 0 ? msg.text : ""}
      </div>
    </AnnounceContext.Provider>
  );
}

export const useAnnounce = (): ((message: string) => void) => useContext(AnnounceContext);

/* ------------------------------------------------------------------ labels and tags */

const TAG_CLASS: Record<LabelKey, string> = {
  confirmed: "bg-ok-bg text-ok-ink",
  unclear: "bg-unc-bg text-unc-ink",
  missing: "bg-mis-bg text-mis-ink",
  out_of_scope: "bg-out-bg text-out-ink",
};

export function LabelTag({ label, className = "" }: { label: LabelKey; className?: string }) {
  const l = LABELS[label];
  return (
    <span className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium whitespace-nowrap ${TAG_CLASS[label]} ${className}`}>
      <span aria-hidden="true" className="text-[12px]">
        {l.symbol}
      </span>
      {l.word}
    </span>
  );
}

export function UserTag({ kind }: { kind: "edited" | "added" | "reply" }) {
  if (kind === "reply") return <ReplyTag />;
  return (
    <span className="inline-flex items-center gap-1 text-[13px] whitespace-nowrap text-user-ink">
      <span aria-hidden="true">✎</span>
      {kind === "edited" ? "Edited by you" : "Added by you"}
    </span>
  );
}

/** “✓ Confirmed · client reply” (plan I3): the client's reply settled this. */
export function ReplyTag() {
  return (
    <span className="inline-flex items-center gap-1 text-[13px] whitespace-nowrap text-ok-ink">
      <span aria-hidden="true">✓</span>
      Confirmed · client reply
    </span>
  );
}

export function Tbc() {
  return <span className="font-mono text-[13px] text-mis-ink">To be confirmed</span>;
}

/* ------------------------------------------------------------------ buttons */

type Variant = "primary" | "secondary" | "quiet";
const VARIANT: Record<Variant, string> = {
  primary: "bg-ink text-white hover:bg-[#333] disabled:bg-ink-3",
  secondary: "bg-card text-ink border border-line-strong hover:bg-raised",
  quiet: "text-ink-2 hover:bg-raised hover:text-ink",
};

export function Button({ variant = "secondary", size = "md", className = "", ...props }: ComponentProps<"button"> & { variant?: Variant; size?: "sm" | "md" | "lg" }) {
  const sz = size === "lg" ? "h-11 px-5 text-[15px]" : size === "sm" ? "h-8 px-3 text-[13px]" : "h-9 px-4 text-[14px]";
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors duration-150 ease-soft disabled:cursor-not-allowed disabled:opacity-60 ${sz} ${VARIANT[variant]} ${className}`}
    />
  );
}

export function IconButton({ label, children, className = "", ...props }: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={`inline-grid size-8 shrink-0 place-items-center rounded-md text-ink-3 transition-colors duration-150 ease-soft hover:bg-raised hover:text-ink ${className}`}
    >
      {children}
    </button>
  );
}

/** A text link-style action inside rows ("Change label", "Asked in question 3"). */
export function RowAction({ className = "", ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex min-h-6 items-center gap-1 rounded text-[13px] text-ink-2 underline decoration-line-strong underline-offset-4 transition-colors duration-150 ease-soft hover:text-ink hover:decoration-ink ${className}`}
    />
  );
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <button
        type="button"
        role="switch"
        id={id}
        aria-checked={checked}
        aria-describedby={description ? `${id}-d` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors duration-150 ease-soft disabled:opacity-60 ${checked ? "border-ink bg-ink" : "border-line-strong bg-raised"}`}
      >
        <span className={`absolute left-0.5 size-[18px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform duration-150 ease-soft ${checked ? "translate-x-4" : ""}`} />
      </button>
      <span className="min-w-0">
        <label htmlFor={id} className="block cursor-pointer text-[14px] font-medium text-ink">
          {label}
        </label>
        {description ? (
          <span id={`${id}-d`} className="block text-[13px] text-ink-2">
            {description}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ inline edit */

interface InlineEditProps {
  readonly value: string;
  readonly label: string;
  readonly onSave: (text: string) => void;
  readonly onRemove?: () => void;
  readonly removeLabel?: string;
  readonly multiline?: boolean;
  readonly children: ReactNode;
  readonly maxLength?: number;
}

/** Shows content with edit and remove buttons; edits in place, Enter saves, Escape cancels. */
export function InlineEdit({ value, label, onSave, onRemove, removeLabel, multiline, children, maxLength = 300 }: InlineEditProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const editBtn = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (editing) field.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      editBtn.current?.focus();
    }
  }, [editing]);

  const close = (): void => {
    restoreFocus.current = true;
    setEditing(false);
  };
  const save = (): void => {
    if (draft.trim() !== value.trim()) onSave(draft);
    close();
  };

  if (editing) {
    const common = {
      ref: field,
      value: draft,
      maxLength,
      "aria-label": label,
      onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        } else if (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          save();
        }
      },
      className: "w-full rounded-lg border border-line-strong bg-card px-3 py-2 text-[15px] text-ink focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent",
    };
    return (
      <div className="flex w-full flex-col gap-2">
        {multiline ? <textarea rows={3} {...common} /> : <input type="text" {...common} />}
        <div className="flex items-center gap-2">
          <Button size="sm" variant="primary" onClick={save}>
            <Check aria-hidden="true" size={16} strokeWidth={1.75} />
            Save
          </Button>
          <Button size="sm" variant="quiet" onClick={close}>
            Cancel
          </Button>
          <span className="ml-auto text-[12px] text-ink-3">Leave empty and save to remove</span>
        </div>
      </div>
    );
  }
  return (
    <div className="group/row flex w-full items-start gap-2">
      <div className="min-w-0 flex-1 pt-1">{children}</div>
      <div className="reveal flex shrink-0 items-center">
        <IconButton
          ref={editBtn}
          label={`Edit: ${value}`}
          onClick={() => {
            setDraft(value);
            setEditing(true);
          }}
        >
          <Pencil aria-hidden="true" size={16} strokeWidth={1.5} />
        </IconButton>
        {onRemove ? (
          <IconButton label={removeLabel ?? `Remove: ${value}`} onClick={onRemove}>
            <Trash2 aria-hidden="true" size={16} strokeWidth={1.5} />
          </IconButton>
        ) : null}
      </div>
    </div>
  );
}

/** "+ Add …" that opens a one-line input. */
export function AddLine({ label, placeholder, onAdd, disabled }: { label: string; placeholder: string; onAdd: (text: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  useEffect(() => {
    if (open) input.current?.focus();
    else if (restore.current) {
      restore.current = false;
      opener.current?.focus();
    }
  }, [open]);
  const close = (): void => {
    restore.current = true;
    setOpen(false);
    setText("");
  };
  const add = (): void => {
    if (text.trim()) onAdd(text);
    close();
  };
  if (!open) {
    return (
      <RowAction ref={opener} onClick={() => setOpen(true)} disabled={disabled} className="no-underline disabled:opacity-50">
        <span aria-hidden="true" className="text-ink-3">
          +
        </span>{" "}
        {label}
      </RowAction>
    );
  }
  return (
    <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
      <input
        ref={input}
        type="text"
        value={text}
        maxLength={300}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          } else if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
        }}
        className="h-9 min-w-0 flex-1 rounded-lg border border-line-strong bg-card px-3 text-[15px] placeholder:text-ink-3 focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent"
      />
      <div className="flex gap-2">
        <Button size="sm" variant="primary" onClick={add}>
          Add
        </Button>
        <Button size="sm" variant="quiet" onClick={close}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ reason form */

interface ReasonFormProps<T extends string> {
  readonly title: string;
  readonly options?: readonly { readonly value: T; readonly label: ReactNode }[];
  readonly initial?: T;
  readonly reasonRequired: boolean;
  readonly reasonLabel: string;
  readonly validate: (reason: string) => string | null;
  readonly submitLabel: string;
  readonly onSubmit: (reason: string, option: T | undefined) => void;
  readonly onCancel: () => void;
}

/** A small inline form: optional choice, a short reason, save (F10: every change has a visible reason). */
export function ReasonForm<T extends string>({ title, options, initial, reasonRequired, reasonLabel, validate, submitLabel, onSubmit, onCancel }: ReasonFormProps<T>) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState<T | undefined>(initial ?? options?.[0]?.value);
  const [problem, setProblem] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const submit = (): void => {
    const p = reasonRequired || reason.trim() ? validate(reason) : null;
    if (p) {
      setProblem(p);
      return;
    }
    onSubmit(reason, choice);
  };
  return (
    <form
      className="mt-3 flex flex-col gap-3 rounded-xl border border-line bg-raised/60 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      aria-labelledby={`${id}-t`}
    >
      <p id={`${id}-t`} className="text-[14px] font-medium">
        {title}
      </p>
      {options ? (
        <fieldset className="flex flex-wrap gap-2">
          <legend className="sr-only">New label</legend>
          {options.map((o, i) => (
            <label key={o.value} className={`inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1 text-[14px] transition-colors duration-150 ease-soft ${choice === o.value ? "border-ink bg-card" : "border-line-strong bg-card/60 hover:bg-card"}`}>
              <input ref={i === 0 ? first : undefined} type="radio" name={`${id}-o`} value={o.value} checked={choice === o.value} onChange={() => setChoice(o.value)} className="accent-[var(--color-ink)]" />
              {o.label}
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-r`} className="text-[13px] text-ink-2">
          {reasonLabel}
        </label>
        <input
          ref={options ? undefined : first}
          id={`${id}-r`}
          type="text"
          value={reason}
          maxLength={140}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-e` : undefined}
          onChange={(e) => {
            setReason(e.target.value);
            setProblem(null);
          }}
          className="h-9 rounded-lg border border-line-strong bg-card px-3 text-[15px] focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent"
        />
        {problem ? (
          <p id={`${id}-e`} className="text-[13px] text-mis-ink">
            {problem}
          </p>
        ) : null}
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary">
          {submitLabel}
        </Button>
        <Button size="sm" variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ notice */

export function Notice({ tone = "info", children, onDismiss }: { tone?: "info" | "warn"; children: ReactNode; onDismiss?: () => void }) {
  return (
    <div className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-[14px] ${tone === "warn" ? "border-unc-line/30 bg-unc-bg text-unc-ink" : "border-line bg-card text-ink-2"}`}>
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss ? (
        <IconButton label="Dismiss notice" onClick={onDismiss} className="-my-1 -mr-2 size-7">
          <X aria-hidden="true" size={16} strokeWidth={1.5} />
        </IconButton>
      ) : null}
    </div>
  );
}
