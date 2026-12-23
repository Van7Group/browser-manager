import { useState, type ReactNode } from "react";
import type { Category, Profile } from "@browser-manager/core";
import { t, type Key } from "../i18n/i18n.ts";
import { X } from "lucide-react";
import { readInk } from "./ink.ts";
import { isOpen, useApp } from "./state.tsx";

export const COLORS = ["", "#4f83cc", "#4c9a6a", "#c7893a", "#c65d5d", "#8a6fc4"];
const TILES = ["#5b7fb8", "#4c8f73", "#b0713f", "#8b6bb3", "#b45f73", "#4b8a9c", "#7d8450"];
export const tileColor = (n: number) => TILES[n % TILES.length]!;
export const nextColor = (color: string) => COLORS[1 + ((COLORS.indexOf(color) + 5) % 5)]!;

/** Bright colors behind the letters of a profile without a picture. */
const FACES = ["#e8580a", "#0891b2", "#059669", "#7c3aed", "#be123c", "#b45309", "#6366f1", "#0369a1", "#9333ea", "#0f766e"];
const first = (text: string) => ([...text.trim()][0] ?? "?").toUpperCase();

export function Letter({ category: c, size = 20 }: { category: Category; size?: number }) {
  const [broken, setBroken] = useState(""); // the address that did not load; another one is tried again
  const [ink, setInk] = useState<string | null>(null);
  const style = { width: size, height: size };
  if (c.icon && c.icon !== broken) return <img loading="lazy" decoding="async" className={`letter${ink ? ` ink-${ink}` : ""}`} onLoad={(e) => setInk(readInk(e.currentTarget))} src={c.icon} alt="" title={c.name} style={style} onError={() => setBroken(c.icon ?? "")} />;
  return <span className="letter" title={c.name} aria-hidden style={{ ...style, background: c.color || tileColor(c.sortOrder) }}>{first(c.name)}</span>;
}

export function Avatar({ profile: p }: { profile: Profile }) {
  const { running, avatars } = useApp();
  const [broken, setBroken] = useState("");
  const picture = avatars[p.id] === broken ? "" : avatars[p.id];
  return (
    <span className={`ava${isOpen(running.get(p.id)) ? " live" : ""}`} aria-hidden style={{ background: picture ? "transparent" : FACES[(p.id - 1) % FACES.length] }}>
      {picture ? <img src={picture} alt="" onError={() => setBroken(picture ?? "")} /> : p.email.slice(0, 2).toUpperCase()}
    </span>
  );
}

/** Colors in a line, one click each. */
export function Dots({ value, colors, onPick }: { value: string; colors: string[]; onPick: (color: string) => void }) {
  return <div className="dots">{colors.map((c) => <button key={c} type="button" className={value === c ? "on" : ""} aria-pressed={value === c} aria-label={c || t("color.0")} title={c ? undefined : t("color.0")} style={{ background: c || "transparent" }} onClick={() => onPick(c)}>{!c && <X size={11} color="var(--faint)" />}</button>)}</div>;
}

export function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return <button type="button" className={`switch${on ? " on" : ""}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

export function Row({ name, desc, children }: { name: ReactNode; desc?: ReactNode; children?: ReactNode }) {
  return <div className="set-row"><div className="info"><div className="name">{name}</div>{desc && <div className="desc">{desc}</div>}</div>{children}</div>;
}
