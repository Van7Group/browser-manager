import { t, type Key } from "../i18n/i18n.ts";

/** Colors are chosen by eye, but a screen reader needs a word. Close shades of different lists share it. */
const NAMES: Record<string, Key> = {
  "": "color.0",
  "#e8580a": "color.orange", "#f59e0b": "color.amber", "#eab308": "color.yellow", "#22c55e": "color.green", "#10b981": "color.emerald", "#06b6d4": "color.cyan",
  "#0ea5e9": "color.sky", "#3b82f6": "color.blue", "#6366f1": "color.indigo", "#8b5cf6": "color.violet", "#a855f7": "color.purple", "#d946ef": "color.fuchsia",
  "#ec4899": "color.pink", "#f43f5e": "color.raspberry", "#ef4444": "color.red", "#64748b": "color.slate", "#78716c": "color.gray",
  "#c65d5d": "color.red", "#c7893a": "color.yellow", "#4c9a6a": "color.green", "#4f83cc": "color.blue", "#8a6fc4": "color.violet",
  "#5b7fb8": "color.blue", "#4c8f73": "color.green", "#b0713f": "color.brown", "#8b6bb3": "color.violet", "#b45f73": "color.pink", "#4b8a9c": "color.cyan", "#7d8450": "color.olive",
};
export const colorName = (color: string): string => (NAMES[color] ? t(NAMES[color]) : color);
