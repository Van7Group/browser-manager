import { AppError } from "./types.ts";

export function text(value: unknown, max: number, what: string): string {
  if (typeof value !== "string" || value.length > max) throw new AppError("invalid", `${what}: text up to ${max} characters expected`);
  return value;
}

export function name(value: unknown, max = 80, what = "name"): string {
  const s = text(value, max, what).trim();
  if (!s) throw new AppError("invalid", `${what} is empty`);
  return s;
}

export function color(value: unknown): string {
  if (typeof value !== "string" || !/^(#[0-9a-f]{6})?$/i.test(value)) throw new AppError("invalid", "color");
  return value;
}

/** How files of each kind begin. */
const PICTURES: Record<string, RegExp> = { png: /^89504e470d0a1a0a/, jpeg: /^ffd8ff/, webp: /^52494646.{8}57454250/, gif: /^47494638/, "x-icon": /^00000100/ };
const ICON_BYTES = 1024 * 1024;

/** The picture as a data URL, with the kind read from the picture itself. null: not a picture we take. */
export function pictureUrl(bytes: Buffer): string | null {
  const head = bytes.subarray(0, 12).toString("hex"), kind = Object.keys(PICTURES).find((k) => PICTURES[k]!.test(head));
  return kind && bytes.length <= ICON_BYTES ? `data:image/${kind};base64,${bytes.toString("base64")}` : null;
}

export function icon(value: unknown): string | null {
  if (value === null) return null;
  const match = typeof value === "string" && value.length < ICON_BYTES * 2 ? /^data:image\/[a-z-]+;base64,([a-z0-9+/]+=*)$/i.exec(value) : null;
  if (!match || pictureUrl(Buffer.from(match[1]!, "base64")) !== value) throw new AppError("invalid", "icon: a picture up to 1 MB expected");
  return value as string;
}

/** Puts `wanted` into the places its items hold in `current`; everything else stays where it was. */
export function reorderWithin<T>(current: T[], wanted: T[]): T[] {
  const set = new Set(wanted);
  if (set.size !== wanted.length) throw new AppError("invalid", "repeated item in order");
  const known = new Set(current);
  if (wanted.some((x) => !known.has(x))) throw new AppError("not-found", "unknown item in order");
  let next = 0;
  return current.map((x) => (set.has(x) ? wanted[next++]! : x));
}
