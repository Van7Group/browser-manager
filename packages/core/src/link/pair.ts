import { createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
import { AppError } from "../types.ts";

/**
 * CPace (draft-irtf-cfrg-cpace) over ristretto255 with SHA-512, then a proof from each side.
 * Whoever listens or answers in the middle learns nothing about the code; each attempt checks one guess.
 * The guest proves first, so the host never helps to check a guess.
 */
const DSI = "CPaceRistretto255", PURPOSE = "browser-manager pairing 1";
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ", LENGTH = 8, LIFE = 5 * 60_000, TRIES = 5, OPEN = 20, ABOUT = 2000;

export interface Hello { y: string; about: string }
export interface Answer extends Hello { id: number }
/** `words` are three numbers from 0 to 63: the screens show the words with these numbers. */
export interface Paired { key: Buffer; words: number[]; about: string }

const bytes = (s: string | Uint8Array) => (typeof s === "string" ? Buffer.from(s, "utf8") : Buffer.from(s));
function sized(part: string | Uint8Array): Buffer {
  const data = bytes(part), size: number[] = [];
  let n = data.length;
  do { size.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n);
  return Buffer.concat([Buffer.from(size), data]);
}
const join = (...parts: (string | Uint8Array)[]) => Buffer.concat(parts.map(sized));
const sha512 = (...data: Uint8Array[]) => createHash("sha512").update(Buffer.concat(data)).digest();
const wrong = (why: string) => new AppError("code-wrong", why);

/** The base point that only somebody with the code can make. */
function baseOf(code: string) {
  const zeros = Buffer.alloc(Math.max(0, 128 - 1 - sized(code).length - sized(DSI).length));
  return ristretto255_hasher.deriveToCurve!(sha512(join(DSI, code, zeros, PURPOSE, "")));
}

function start(base: Point, about: string): { secret: bigint; hello: Hello } {
  const secret = ristretto255_hasher.hashToScalar(randomBytes(64));
  return { secret, hello: { y: text(base.multiply(secret).toBytes()), about } };
}
type Point = ReturnType<typeof baseOf>;
const text = (data: Uint8Array) => Buffer.from(data).toString("base64url");

/** Everything both sides saw goes into the keys, so a change on the way leaves them with different ones. */
function agree(secret: bigint, theirs: Hello, guest: Hello, host: Hello) {
  let shared: Uint8Array;
  try {
    if (typeof theirs.about !== "string" || theirs.about.length > ABOUT) throw new Error("too long");
    const point = ristretto255.Point.fromBytes(new Uint8Array(Buffer.from(theirs.y, "base64url")));
    if (point.is0()) throw new Error("no strength");
    shared = point.multiply(secret).toBytes();
  } catch {
    throw wrong("the other side sent something unusable");
  }
  const seen = [guest, host].map((h) => join(Buffer.from(h.y, "base64url"), h.about));
  const root = sha512(join(`${DSI}_ISK`, "", shared), ...seen);
  const derive = (what: string, size: number) => Buffer.from(hkdfSync("sha512", root, "", `${PURPOSE} ${what}`, size));
  const proof = (side: "guest" | "host") => createHmac("sha256", derive("proof", 32)).update(side).digest();
  return { proof, result: { key: derive("key", 32), words: [...derive("words", 3)].map((b) => b & 63), about: theirs.about } satisfies Paired };
}
const matches = (proof: Buffer, given: unknown) => {
  const got = Buffer.from(typeof given === "string" ? given : "", "base64url");
  return got.length === proof.length && timingSafeEqual(got, proof);
};

/** The computer that shows the code. */
export function openPairing(about: string, now: () => number = Date.now) {
  const code = Array.from({ length: LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  const base = baseOf(code), until = now() + LIFE, open = new Map<number, ReturnType<typeof agree>>();
  let left = TRIES;
  const over = () => left <= 0 || now() >= until;
  const alive = () => { if (over()) { open.clear(); throw new AppError("code-over", "the code is used up"); } };
  return {
    code, until, over,
    cancel(): void { left = 0; open.clear(); },
    answer(hello: Hello): Answer {
      alive();
      const mine = start(base, about), agreed = agree(mine.secret, hello, hello, mine.hello), id = randomInt(2 ** 47); // a stranger must not spend the attempt of somebody else
      open.set(id, agreed);
      if (open.size > OPEN) open.delete(open.keys().next().value!);
      return { ...mine.hello, id };
    },
    /** Gives the proof for the guest. The code is spent by the first right one. */
    finish(id: number, tag: string): Paired & { tag: string } {
      alive();
      const agreed = open.get(id);
      open.delete(id);
      if (!agreed) throw wrong("unknown attempt");
      if (!matches(agreed.proof("guest"), tag)) {
        left--;
        alive();
        throw wrong("the code is different");
      }
      left = 0;
      open.clear();
      return { ...agreed.result, tag: text(agreed.proof("host")) };
    },
  };
}

/** The computer where the code is typed. One object is one attempt. */
export function joinPairing(typed: string, about: string) {
  const code = typed.toUpperCase().replace(/[\s-]/g, "").replaceAll("O", "0").replace(/[IL]/g, "1");
  if (code.length !== LENGTH || [...code].some((c) => !LETTERS.includes(c))) throw wrong("not a code");
  const mine = start(baseOf(code), about);
  let agreed: ReturnType<typeof agree> | null = null;
  return {
    hello: mine.hello,
    check(answer: Answer): string {
      if (agreed) throw wrong("already answered");
      agreed = agree(mine.secret, answer, mine.hello, answer);
      return text(agreed.proof("guest"));
    },
    finish(tag: string): Paired {
      if (!agreed || !matches(agreed.proof("host"), tag)) throw wrong("the other side does not know the code");
      return agreed.result;
    },
  };
}
