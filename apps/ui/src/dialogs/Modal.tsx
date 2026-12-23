import { createContext, useContext, useEffect, useRef, type ReactNode, type SubmitEvent } from "react";

export interface Guard {
  /** Something typed would be lost: ask before closing. */
  dirty?: boolean;
  /** The window saves and closes itself. */
  leave?: () => void;
}
export interface Frame {
  close(): void; // asks first when something typed would be lost
  guard: { current: Guard | null };
}
export const FrameContext = createContext<Frame>({ close() {}, guard: { current: null } });

/** While `dirty` is true, closing this window without saving asks first. */
export function useGuard(dirty: boolean): void {
  const { guard } = useContext(FrameContext);
  useEffect(() => {
    guard.current = { dirty };
  });
}

export function Modal({ title, children, actions, onSubmit, wide }: { title: string; wide?: boolean; children: ReactNode; actions: ReactNode; onSubmit?: () => unknown }) {
  const { close } = useContext(FrameContext);
  const busy = useRef(false);
  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (busy.current) return; // the second half of a double click
    busy.current = true;
    try {
      await onSubmit?.();
    } finally {
      busy.current = false;
    }
  };
  return (
    <div className="dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form className={`modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} onSubmit={submit}>
        <h3>{title}</h3>
        {children}
        <div className="acts">{actions}</div>
      </form>
    </div>
  );
}

/** Puts the cursor into the first field when the window opens. */
export function useFirstFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}
