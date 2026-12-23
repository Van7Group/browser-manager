import { expect, test } from "vitest";
import { joinPairing, openPairing } from "../src/link/pair.ts";
import { codeOf } from "./helpers.ts";

const HOST = '{"id":"host"}', GUEST = '{"id":"guest"}';
const other = (code: string) => (code[0] === "A" ? "B" : "A") + code.slice(1);

function meet(host: ReturnType<typeof openPairing>, code = host.code, about = GUEST) {
  const guest = joinPairing(code, about), answer = host.answer(guest.hello);
  return { guest, answer, tag: guest.check(answer) };
}

test("the right code gives both sides one key, the same words and the names of each other", () => {
  const host = openPairing(HOST), { guest, answer, tag } = meet(host);
  const a = host.finish(answer.id, tag), b = guest.finish(a.tag);
  expect(a.key).toHaveLength(32);
  expect(b.key.equals(a.key)).toBe(true);
  expect(a.words).toHaveLength(3);
  expect(b.words).toEqual(a.words);
  expect([a.about, b.about]).toEqual([GUEST, HOST]);
});

test("the code is eight signs that are not mixed up, and it may be typed carelessly", () => {
  const host = openPairing(HOST);
  expect(host.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
  expect(new Set(Array.from({ length: 50 }, () => openPairing(HOST).code)).size).toBe(50);
  const typed = ` ${host.code.slice(0, 4)}-${host.code.slice(4)} `.toLowerCase().replace("0", "o").replace("1", "l");
  const { answer, tag } = meet(host, typed);
  expect(host.finish(answer.id, tag).key).toHaveLength(32);
  expect(codeOf(() => joinPairing("ABC", GUEST))).toBe("code-wrong");
});

test("a wrong code opens nothing, and the fifth mistake ends the code", () => {
  const host = openPairing(HOST);
  for (let i = 0; i < 5; i++) {
    const { answer, tag } = meet(host, other(host.code));
    expect(codeOf(() => host.finish(answer.id, tag))).toBe(i < 4 ? "code-wrong" : "code-over");
  }
  expect(host.over()).toBe(true);
  expect(codeOf(() => meet(host))).toBe("code-over");
});

test("many attempts opened together do not give more than five guesses", () => {
  const host = openPairing(HOST), right = meet(host);
  const wrong = Array.from({ length: 5 }, () => meet(host, other(host.code)));
  for (const w of wrong) codeOf(() => host.finish(w.answer.id, w.tag));
  expect(codeOf(() => host.finish(right.answer.id, right.tag))).toBe("code-over");
});

test("one attempt cannot be answered twice", () => {
  const host = openPairing(HOST), { answer, tag } = meet(host);
  expect(codeOf(() => host.finish(answer.id, Buffer.alloc(32).toString("base64url")))).toBe("code-wrong");
  expect(codeOf(() => host.finish(answer.id, tag))).toBe("code-wrong");
});

test("the code lives five minutes and works once, also when two devices type it together", () => {
  let now = 1000;
  const late = openPairing(HOST, () => now), slow = meet(late);
  now += 5 * 60_000 - 1;
  expect(late.over()).toBe(false);
  now += 1;
  expect(late.over()).toBe(true);
  expect(codeOf(() => late.finish(slow.answer.id, slow.tag))).toBe("code-over");
  const host = openPairing(HOST), one = meet(host), two = meet(host);
  host.finish(one.answer.id, one.tag);
  expect(codeOf(() => host.finish(two.answer.id, two.tag))).toBe("code-over");
  expect(codeOf(() => meet(host))).toBe("code-over");
});

test("whatever is replaced on the way, the sides do not agree", () => {
  const evil = '{"id":"evil"}', point = joinPairing("AAAAAAAA", evil).hello.y;
  for (const change of [{ about: evil }, { y: point }]) {
    const host = openPairing(HOST), guest = joinPairing(host.code, GUEST), answer = host.answer({ ...guest.hello, ...change });
    expect(codeOf(() => host.finish(answer.id, guest.check(answer)))).toBe("code-wrong");
  }
  for (const change of [{ about: evil }, { y: point }]) {
    const host = openPairing(HOST), guest = joinPairing(host.code, GUEST), answer = host.answer(guest.hello);
    expect(codeOf(() => host.finish(answer.id, guest.check({ ...answer, ...change })))).toBe("code-wrong");
  }
  const host = openPairing(HOST), { guest, answer, tag } = meet(host);
  host.finish(answer.id, tag);
  expect(codeOf(() => guest.finish(tag))).toBe("code-wrong"); // its own proof sent back
});

test("points without strength and rubbish are refused", () => {
  const zero = Buffer.alloc(32).toString("base64url");
  for (const y of [zero, "", "AAAA", Buffer.alloc(32, 255).toString("base64url"), 5 as unknown as string]) {
    const host = openPairing(HOST);
    expect(codeOf(() => host.answer({ y, about: GUEST })), String(y)).toBe("code-wrong");
    expect(codeOf(() => joinPairing(host.code, GUEST).check({ id: 1, y, about: HOST })), String(y)).toBe("code-wrong");
  }
  expect(codeOf(() => openPairing(HOST).answer({ y: joinPairing("AAAAAAAA", GUEST).hello.y, about: "x".repeat(5000) }))).toBe("code-wrong");
});
