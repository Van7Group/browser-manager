import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import type { MenuItem } from "./state.tsx";

export interface OpenMenu {
  x: number;
  y: number;
  items: MenuItem[];
  back: Element | null;
}

export function Menu({ menu, onClose, onPick }: { menu: OpenMenu; onClose: () => void; onPick: (item: MenuItem) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const at = fit(menu, el.offsetWidth, el.offsetHeight);
    el.style.left = `${at.x}px`;
    el.style.top = `${at.y}px`;
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);
  const walk = (e: KeyboardEvent) => {
    if (e.key === "Tab") return e.preventDefault();
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...box.current!.querySelectorAll("button")];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return (
    <>
      <div className="ctx-backdrop" onMouseDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div className="ctx-menu" role="menu" ref={box} onKeyDown={walk}>
        {menu.items.map((item) => (
          <button key={item.text} role="menuitem" className={item.danger ? "danger" : ""} onClick={() => onPick(item)}>{item.icon}{item.text}</button>
        ))}
      </div>
    </>
  );
}

/** Keeps a window of this size on the screen. The page may be drawn smaller or larger than the mouse counts. */
export function fit(at: { x: number; y: number }, width: number, height: number): { x: number; y: number } {
  const zoom = (document.body as { currentCSSZoom?: number }).currentCSSZoom || 1;
  const one = (v: number, room: number, size: number) => Math.max(8, Math.min(v / zoom, room / zoom - size - 8));
  return { x: one(at.x, innerWidth, width), y: one(at.y, innerHeight, height) };
}

/** The same list with one item moved a step up or down. */
export function swap<T>(list: T[], item: T, by: 1 | -1): T[] {
  const next = [...list], at = next.indexOf(item), other = next[at + by];
  if (at >= 0 && other !== undefined) [next[at], next[at + by]] = [other, item];
  return next;
}

/** Where a menu opened by a button should appear. */
export const under = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.bottom + 4 };
};
