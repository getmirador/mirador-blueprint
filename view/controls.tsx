import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

type DismissRef = RefObject<HTMLElement | null>;

/** Closes a popover when the user clicks outside its ref(s) or presses Escape. */
export function useDismiss(refs: DismissRef | readonly DismissRef[], open: boolean, close: () => void) {
  const list = useRef<readonly DismissRef[]>([]);
  list.current = Array.isArray(refs) ? refs : [refs];
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && list.current.some((ref) => ref.current?.contains(target))) return;
      close();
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
  }, [open, close]);
}

export interface PopoverProps {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose(): void;
  align?: "left" | "right";
  className?: string;
  role: "menu" | "dialog";
  "aria-label": string;
  children: ReactNode;
}

const POPOVER_GAP = 4;
const POPOVER_MARGIN = 8;

/**
 * Floating menu or dialog rendered in a document.body portal with fixed viewport positioning so scrollable bars
 * (such as the toolbar's overflow-x: auto) never clip it, and clamped to stay inside the viewport.
 */
export function Popover({ anchor, open, onClose, align = "left", className, role, "aria-label": ariaLabel, children }: PopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  useDismiss([anchor, panel], open, onClose);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = anchor.current;
      const box = panel.current;
      if (!trigger || !box) return;
      const rect = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = box.offsetWidth;
      const height = box.offsetHeight;
      const below = rect.bottom + POPOVER_GAP;
      const above = rect.top - POPOVER_GAP - height;
      const showAbove = below + height > vh - POPOVER_MARGIN && above >= POPOVER_MARGIN;
      const top = showAbove ? above : Math.max(POPOVER_MARGIN, below);
      const room = showAbove ? rect.top - POPOVER_GAP - POPOVER_MARGIN : vh - top - POPOVER_MARGIN;
      const desiredLeft = align === "right" ? rect.right - width : rect.left;
      const left = Math.max(POPOVER_MARGIN, Math.min(desiredLeft, vw - width - POPOVER_MARGIN));
      box.style.top = `${Math.round(top)}px`;
      box.style.left = `${Math.round(left)}px`;
      box.style.maxHeight = `${Math.max(120, Math.round(Math.min(vh * 0.65, room)))}px`;
    };
    place();
    const onScroll = (event: Event) => {
      if (panel.current && event.target instanceof Node && panel.current.contains(event.target)) return;
      place();
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, anchor, align]);

  if (!open) return null;
  return createPortal(
    <div ref={panel} className={className ? `bp-popover ${className}` : "bp-popover"} role={role} aria-label={ariaLabel}>
      {children}
    </div>,
    document.body,
  );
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
