import { expect, test } from "vitest";
import { inkOf } from "../src/app/ink.ts";

const picture = (...parts: [number, number[]][]) => new Uint8ClampedArray(parts.flatMap(([n, p]) => Array.from({ length: n }, () => p).flat()));
const none = [0, 0, 0, 0], black = [10, 10, 10, 255], white = [250, 250, 250, 255], red = [220, 40, 40, 255];

test("only a one-colored picture without a background needs help", () => {
  expect(inkOf(picture([60, none], [40, black]))).toBe("dark");
  expect(inkOf(picture([60, none], [40, white]))).toBe("light");
  expect(inkOf(picture([60, none], [40, red]))).toBeNull();
  expect(inkOf(picture([90, black], [10, white]))).toBeNull();
  expect(inkOf(picture([60, none], [20, black], [20, red]))).toBeNull();
  expect(inkOf(picture([100, none]))).toBeNull();
});
