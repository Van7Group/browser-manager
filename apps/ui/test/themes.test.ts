import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { THEMES } from "../src/themes/themes.ts";

const css = readFileSync(new URL("../src/themes/themes.css", import.meta.url), "utf8");
const vars = (selector: string): Record<string, string> => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? {} : Object.fromEntries([...css.slice(at, css.indexOf("}", at)).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!]));
};
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

test("has 48 different themes", () => {
  expect(new Set(THEMES.map((t) => t.id)).size).toBe(48);
});

test("text is readable in every theme, dark and light", () => {
  const bad: string[] = [];
  for (const { id } of THEMES) {
    const dark = vars(`[data-theme="${id}"]`);
    for (const [mode, v] of [["dark", dark], ["light", { ...dark, ...vars(`[data-theme="${id}"][data-mode="light"]`) }]] as const) {
      for (const ink of ["text", "dim", "faint"]) for (const paper of ["card", "outer", "composer"]) {
        const c = v[ink] && v[paper] ? contrast(v[ink], v[paper]) : 0;
        if (c < 4.5) bad.push(`${id} ${mode} ${ink} on ${paper}: ${c.toFixed(2)}`);
      }
    }
  }
  expect(bad).toEqual([]);
});
