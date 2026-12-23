import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { openStore, type Store } from "../src/store.ts";
import type { ErrorCode } from "../src/types.ts";

const dirs: string[] = [];
const stores: Store[] = [];

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "bm-test-"));
  dirs.push(dir);
  return dir;
}

export function tempStore(dir = tempDir()): Store {
  const store = openStore(join(dir, "data.db"));
  store.db.exec("PRAGMA synchronous = OFF"); // only for speed of tests: the crash test writes from its own process
  stores.push(store);
  return store;
}

export function codeOf(run: () => unknown): ErrorCode | "no-error" | "other" {
  try {
    run();
    return "no-error";
  } catch (e) {
    return (e as { code?: ErrorCode }).code ?? "other";
  }
}

afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});
