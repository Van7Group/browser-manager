import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeSafely } from "./safely.ts";

export interface Box { x: number; y: number; width: number; height: number }
export const LEAST = { width: 720, height: 520 };
const fileOf = (dir: string) => join(dir, "window.json");

export function saveFrame(dir: string, { x, y, width, height }: Box, maximized: boolean): void {
  try {
    writeSafely(fileOf(dir), JSON.stringify({ x, y, width, height, maximized }));
  } catch (e) {
    console.error("the place of the window was not saved:", (e as Error).message);
  }
}

/** On a screen at 125 % Windows makes the window some points bigger than asked. What the person has not changed is kept as asked, or it would grow at every start. */
export function steady(asked: Partial<Box> & { width: number; height: number }, given: Box, now: Box): Box {
  const side = (s: keyof Box) => (Math.abs(now[s] - given[s]) <= 2 ? asked[s] ?? now[s] : now[s]);
  return { x: side("x"), y: side("y"), width: side("width"), height: side("height") };
}

/** Where the window was the last time. Its place is used only while it can still be seen on one of the screens. */
export function readFrame(dir: string, screens: Box[]): Partial<Box> & { width: number; height: number; maximized: boolean } {
  let was: Partial<Box & { maximized: boolean }> | null = null;
  try {
    was = JSON.parse(readFileSync(fileOf(dir), "utf8"));
  } catch {
    // The first start, or a spoiled file.
  }
  const { x, y, width, height } = was ?? {};
  if (![x, y, width, height].every(Number.isSafeInteger)) return { width: 1100, height: 750, maximized: false };
  const fit = (side: "width" | "height", size: number) => Math.max(LEAST[side], Math.min(size, Math.max(...screens.map((s) => s[side]))));
  const seen = screens.some((s) => x! + width! > s.x + 100 && x! < s.x + s.width - 100 && y! >= s.y - 10 && y! < s.y + s.height - 50);
  return { ...(seen ? { x: x!, y: y! } : {}), width: fit("width", width!), height: fit("height", height!), maximized: was!.maximized === true };
}

const SOON = 60_000;
/** What to do when the page of the window broke: load it again, but not in a circle. */
export function createReviver({ reload, tell, now = Date.now }: { reload(): void; tell(): void; now?: () => number }) {
  let last = -Infinity;
  return (reason: string): void => {
    if (reason === "clean-exit") return;
    const again = now() - last < SOON;
    last = now();
    if (again) tell();
    else reload();
  };
}
