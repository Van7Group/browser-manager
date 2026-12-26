import { useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { colorName } from "./colors.ts";
import { fit, under } from "./Menu.tsx";

/** Colors for profiles. */
export const MARKS = ["", "#e8580a", "#f59e0b", "#eab308", "#22c55e", "#10b981", "#06b6d4", "#0ea5e9", "#3b82f6", "#6366f1", "#8b5cf6", "#a855f7", "#d946ef", "#ec4899", "#f43f5e", "#ef4444", "#64748b", "#78716c"];
/** Colors for notes. */
export const PAPERS = ["", "#c65d5d", "#c7893a", "#4c9a6a", "#4f83cc", "#8a6fc4"];

/** A colored square that offers other colors. */
export function ColorPick({ value, colors, label, onPick, onAlt, className = "" }: { value: string; colors: string[]; label: string; onPick: (color: string) => void; onAlt?: () => void; className?: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => { setAt(null); button.current?.focus(); };
  const width = colors.length > 9 ? 9 : colors.length;
  const place = at && fit(at, width * 27 + 16, Math.ceil(colors.length / width) * 27 + 16);
  return (
    <>
      <button type="button" ref={button} className={`swatch${value ? "" : " none"} ${className}`} style={value ? { background: value } : undefined} title={label} aria-label={label} aria-haspopup="menu"
        onClick={(e) => { e.stopPropagation(); setAt(under(e.currentTarget)); }} onContextMenu={onAlt && ((e) => { e.preventDefault(); e.stopPropagation(); onAlt(); })} />
      {place && <>
        <div className="ctx-backdrop" onMouseDown={(e) => { e.stopPropagation(); close(); }} onClick={(e) => e.stopPropagation()} />
        <div className="ctx-menu colors" role="menu" style={{ "--cols": width, left: place.x, top: place.y } as CSSProperties} onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.stopPropagation(); return close(); }
            if (e.key === "Tab") return e.preventDefault();
            const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: width, ArrowUp: -width }[e.key];
            if (!step) return;
            e.preventDefault();
            const all = [...e.currentTarget.querySelectorAll("button")];
            all[all.indexOf(document.activeElement as HTMLButtonElement) + step]?.focus();
          }}>
          {colors.map((c, i) => (
            <button key={c} type="button" role="menuitem" autoFocus={colors.includes(value) ? c === value : i === 0} className={`swatch${c ? "" : " none"}${c === value ? " on" : ""}`} style={c ? { background: c } : undefined} aria-label={colorName(c)} title={colorName(c)}
              onClick={() => { close(); if (c !== value) onPick(c); }}>{!c && <X size={12} />}</button>
          ))}
        </div>
      </>}
    </>
  );
}
