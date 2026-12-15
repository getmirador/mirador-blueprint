import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode, type RefObject } from "react";

/** Closes a popover when the user clicks outside it or presses Escape. */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [ref, open, close]);
}

/**
 * Applies a draft once: Enter and the blur after it, before the board comes back changed, would otherwise both send it.
 * `onValue` runs when the board's value changes.
 */
function useCommitOnce(value: string, draft: string, onCommit: (value: string) => void, onValue: () => void) {
  const sent = useRef<string | null>(null);
  useEffect(() => {
    sent.current = null;
    onValue();
  }, [value]);
  return () => {
    if (draft === value || draft === sent.current) return;
    sent.current = draft;
    onCommit(draft);
  };
}

type CommitInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  onCommit(value: string): void;
};

/**
 * A text input that applies its value once, on Enter or when it loses focus, rather than on every key: each change is
 * one undoable step. Escape puts back what the board has.
 */
export function CommitInput({ value, onCommit, ...rest }: CommitInputProps) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const cancelled = useRef(false);
  const commit = useCommitOnce(value, draft, onCommit, () => !focused.current && setDraft(value));
  return (
    <input
      {...rest}
      value={draft}
      onFocus={() => (focused.current = true)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        focused.current = false;
        if (cancelled.current) cancelled.current = false;
        else commit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          cancelled.current = true;
          setDraft(value);
          (event.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** A textarea that applies its text when it loses focus, or on ⌘/Ctrl+Enter. */
export function CommitTextarea({ value, onCommit, label }: { value: string; onCommit(value: string): void; label: string }) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const cancelled = useRef(false);
  const commit = useCommitOnce(value, draft, onCommit, () => !focused.current && setDraft(value));
  return (
    <textarea
      aria-label={label}
      value={draft}
      rows={3}
      onFocus={() => (focused.current = true)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        focused.current = false;
        if (cancelled.current) cancelled.current = false;
        else commit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          cancelled.current = true;
          setDraft(value);
          (event.target as HTMLTextAreaElement).blur();
        }
      }}
    />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="bp-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** A colour from a few swatches or typed, with a way back to the default. */
export function ColorField({ label, value, swatches, onCommit }: { label: string; value: string | undefined; swatches: string[]; onCommit(value: string | null): void }) {
  return (
    <div className="bp-field">
      <span>{label}</span>
      <div className="row wrap">
        {swatches.map((swatch) => (
          <button
            key={swatch}
            type="button"
            className="bp-swatch"
            aria-label={`${label} ${swatch}`}
            aria-pressed={value?.toLowerCase() === swatch}
            title={swatch}
            style={{ background: swatch }}
            onClick={() => onCommit(swatch)}
          />
        ))}
        <CommitInput aria-label={label} placeholder="default" value={value ?? ""} onCommit={(typed) => onCommit(typed.trim() === "" ? null : typed.trim())} style={{ width: 74, flex: "none" }} />
      </div>
    </div>
  );
}
