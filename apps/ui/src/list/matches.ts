const LATIN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const CYRILLIC = ["йцукенгшщзхъфывапролджэячсмитьбюё", "йцукенгшщзхїфівапролджєячсмитьбюʼ"];

const table = (from: string, to: string) => new Map([...from].map((c, i) => [c, to[i]!]));
const swaps = [...CYRILLIC.map((c) => table(LATIN, c)), new Map(CYRILLIC.flatMap((c) => [...table(c, LATIN)]))];
const swap = (s: string, map: Map<string, string>) => [...s].map((c) => map.get(c) ?? c).join("");

/** True when every word of the query is in the text, also if it was typed in the wrong keyboard layout. */
export function found(query: string, text: string): boolean {
  const hay = text.toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every((word) => hay.includes(word) || swaps.some((map) => hay.includes(swap(word, map))));
}

/** `shown` is the note visible in the open category. "#7" means the profile with number 7. */
export function matches(query: string, p: { id: number; email: string; note: string }, shown = ""): boolean {
  const number = /^\s*#(\d+)\s*$/.exec(query);
  if (number) return p.id === Number(number[1]);
  return found(query, `${p.email} ${p.note} ${shown} ${p.id}`);
}
