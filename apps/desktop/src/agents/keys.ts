import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SafeStorage } from "../vault.ts";

/** Compares without telling by the time how much of a guess was right. */
export function same(a: string, b: string): boolean {
  const hash = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
}

/** Works for one profile only. */
export const extensionToken = (secret: string, profileId: number) => `${profileId}.${createHmac("sha256", secret).update(`profile ${profileId}`).digest("base64url")}`;
export function profileOf(secret: string, token: string): number | null {
  const id = Number(token.split(".")[0]);
  return Number.isSafeInteger(id) && id > 0 && same(token, extensionToken(secret, id)) ? id : null;
}

interface Keys { key: string; extension: string }

/** The access key lies on the disk only in a form that this Windows account can read. Losing it costs nothing: a new one is made. */
export function openAgentKeys(dir: string, safe: SafeStorage) {
  const file = join(dir, "agents.key");
  const fresh = () => randomBytes(32).toString("base64url");
  let keys: Keys | null = null;
  try {
    if (existsSync(file)) keys = JSON.parse(safe.decryptString(readFileSync(file)));
  } catch {
    keys = null;
  }
  function save(next: Keys): Keys {
    writeFileSync(`${file}.part`, safe.encryptString(JSON.stringify(next)));
    renameSync(`${file}.part`, file);
    return (keys = next);
  }
  const all = () => keys ?? save({ key: fresh(), extension: fresh() });
  return {
    key: () => all().key,
    extension: () => all().extension,
    /** The old key stops working at once. Open profiles keep their own tokens. */
    renew: () => save({ ...all(), key: fresh() }).key,
  };
}
export type AgentKeys = ReturnType<typeof openAgentKeys>;
