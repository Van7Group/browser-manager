// @vitest-environment jsdom
import { beforeEach, expect, test } from "vitest";
// @ts-expect-error the extension is plain JavaScript
import * as page from "../extension/page.js";

beforeEach(() => {
  // jsdom has no layout: without this everything looks hidden.
  Element.prototype.getBoundingClientRect = () => ({ width: 10, height: 10 }) as DOMRect;
  Element.prototype.scrollIntoView = () => {};
});
const values = () => JSON.stringify(page.snapshot());

test("hides a password however the page writes its type, also after the page shows it", () => {
  document.body.innerHTML = `<input type="Password" value="hunter2"><input autocomplete="CC-Number" value="4111"><input name="city" value="Odesa">
    <button onclick="document.querySelector('input').type = 'text'">Show</button>`;
  document.querySelector("button")!.onclick = () => void (document.querySelector("input")!.type = "text");
  expect(values()).not.toMatch(/hunter2|4111/);
  page.click(3);
  expect(document.querySelector("input")!.type).toBe("text");
  expect(values()).not.toMatch(/hunter2|4111/);
  expect(values()).toContain("Odesa");
});

test("says when a long page was cut", () => {
  document.body.innerHTML = "<button>x</button>".repeat(300);
  expect([page.snapshot().truncated, page.snapshot().elements.length]).toEqual([true, 250]);
  document.body.innerHTML = "<button>x</button>";
  expect(page.snapshot().truncated).toBe(undefined);
  Object.defineProperty(document.body, "innerText", { value: "x".repeat(20_001), configurable: true });
  expect([page.text().truncated, page.text().text.length]).toEqual([true, 20_000]);
  Object.defineProperty(document.body, "innerText", { value: "short", configurable: true });
  expect(page.text().truncated).toBe(undefined);
});
