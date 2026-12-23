import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { serveUi } from "../src/protocol.ts";

let root: string, serve: (url: string) => Promise<Response>;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "bm-ui-"));
  mkdirSync(join(root, "ui"));
  writeFileSync(join(root, "ui", "index.html"), "<p>hi</p>");
  writeFileSync(join(root, "private.txt"), "no");
  serve = serveUi(join(root, "ui"));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("gives the page with a strict policy", async () => {
  const r = await serve("app://ui/");
  expect([r.status, r.headers.get("content-type")]).toEqual([200, "text/html; charset=utf-8"]);
  expect(r.headers.get("content-security-policy")).toContain("default-src 'self'");
  expect(await r.text()).toBe("<p>hi</p>");
});

test.each(["app://ui/../private.txt", "app://ui/%2e%2e/private.txt", "app://ui/..%2fprivate.txt", "app://ui/..%5cprivate.txt", "app://ui/%", "app://other/index.html", "app://ui/missing.js"])("gives nothing for %s", async (url) => {
  expect((await serve(url)).status).toBe(404);
});
