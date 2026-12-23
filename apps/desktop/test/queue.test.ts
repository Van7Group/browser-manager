import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createQueue } from "../src/agents/queue.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("a command that nobody took in time is never carried out later", async () => {
  const queue = createQueue();
  const lost = queue.send(1, "page.click", {}, 1000).catch((e) => e.message);
  await vi.advanceTimersByTimeAsync(1001);
  expect(await lost).toMatch(/did not answer/);
  const poll = queue.poll(1, 500);
  await vi.advanceTimersByTimeAsync(501);
  expect(await poll).toBe(null);
});

test("wakes a waiting extension at once and keeps the order", async () => {
  const queue = createQueue();
  const poll = queue.poll(1, 20_000);
  void queue.send(1, "a", {}).catch(() => {});
  void queue.send(1, "b", {}).catch(() => {});
  expect((await poll)!.action).toBe("a");
  expect((await queue.poll(1, 0))!.action).toBe("b");
});

test("a poll that was cut off does not swallow a command", async () => {
  const queue = createQueue(), gone = new AbortController();
  const dead = queue.poll(1, 20_000, gone.signal);
  gone.abort();
  expect(await dead).toBe(null);
  void queue.send(1, "a", {}).catch(() => {});
  expect((await queue.poll(1, 0))!.action).toBe("a");
});

test("knows which extension is connected", async () => {
  const queue = createQueue();
  expect(queue.connected(1)).toBe(false);
  void queue.poll(1, 20_000);
  expect(queue.connected(1)).toBe(true);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(queue.connected(1)).toBe(true);
  await vi.advanceTimersByTimeAsync(46_000);
  expect(queue.connected(1)).toBe(false);
});
