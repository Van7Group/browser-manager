import { STRINGS } from "./strings.ts";

export const LANGS = ["en", "ru", "uk", "ro"] as const;
export type Lang = (typeof LANGS)[number];
export type Key = keyof typeof STRINGS;
export const LANG_NAMES: Record<Lang, string> = { en: "English", ru: "Русский", uk: "Українська", ro: "Română" };

// Order of the "|" parts in a counted text.
const FORMS: Record<Lang, Intl.LDMLPluralRule[]> = { en: ["one", "other"], ru: ["one", "few", "many"], uk: ["one", "few", "many"], ro: ["one", "few", "other"] };

let lang: Lang = "en";
export const currentLang = () => lang;

/** The whole interface is drawn again after this, see App. */
export function setLang(next: Lang): void {
  lang = next;
  if (typeof document !== "undefined") document.documentElement.lang = next;
}

export function systemLang(): Lang {
  const wanted = navigator.languages.map((l) => l.slice(0, 2));
  return (wanted.find((l) => (LANGS as readonly string[]).includes(l)) as Lang | undefined) ?? "en";
}

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));

export function t(key: Key, values: Record<string, string | number> = {}): string {
  return fill(STRINGS[key][LANGS.indexOf(lang)]!, values);
}

export function plural(key: Key, n: number): string {
  const parts = STRINGS[key][LANGS.indexOf(lang)]!.split("|");
  const at = FORMS[lang].indexOf(new Intl.PluralRules(lang).select(n));
  return fill(parts[at] ?? parts.at(-1)!, { n });
}
