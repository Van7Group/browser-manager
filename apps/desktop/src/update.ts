import { createHash, createPublicKey, verify } from "node:crypto";
import { createWriteStream, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError, type UpdateState } from "@browser-manager/core";

export interface UpdateConfig { repository: string | null; publicKey: string | null }
interface Release { v: 1; version: string; notes: string; file: string; size: number; sha256: string }
interface Deps {
  dir: string;
  version: string;
  config: UpdateConfig;
  /** False for a portable copy: it is replaced by hand. */
  installed: boolean;
  /** How long a download may bring nothing. */
  silence?: number;
  get?: typeof fetch;
  run(installer: string): void;
}

const LIMIT = 400_000_000;
const parts = (v: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number) ?? null;
export function isNewer(a: string, b: string): boolean {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i]! > y[i]!;
}
const bad = (why: string) => new AppError("update-bad", why);

/** Takes only what is signed by the key of the project. The key lies inside the program, not beside the download. */
export function createUpdates({ dir, version, config, installed, silence = 60_000, get = fetch, run }: Deps) {
  const configured = Boolean(config.repository && config.publicKey);
  const page = `https://github.com/${config.repository}/releases/latest`;
  let latest: Release | null = null, progress: number | null = null;
  const state = (): UpdateState => ({ configured, version, installed, latest: latest && { version: latest.version, notes: latest.notes }, progress });

  async function load(name: string, signal = AbortSignal.timeout(60_000)): Promise<Response> {
    let answer: Response;
    try {
      answer = await get(`${page}/download/${name}`, { signal });
    } catch (e) {
      throw new AppError("offline", (e as Error).message);
    }
    if (!answer.ok || !answer.body) throw new AppError("offline", `answer ${answer.status}`);
    return answer;
  }
  const small = async (name: string) => {
    const data = Buffer.from(await (await load(name)).arrayBuffer());
    if (data.length > 100_000) throw bad("the description is too long");
    return data;
  };

  return {
    state,
    page: configured ? page : null,
    async check(): Promise<UpdateState> {
      if (!configured) return state();
      const [text, proof] = await Promise.all([small("latest.json"), small("latest.json.sig")]);
      const key = createPublicKey({ key: Buffer.from(config.publicKey!, "base64"), format: "der", type: "spki" });
      if (!verify(null, text, key, Buffer.from(proof.toString().trim(), "base64"))) throw bad("the signature does not fit");
      const r = JSON.parse(text.toString("utf8")) as Release;
      if (r.v !== 1 || !parts(r.version) || !/^[\w.-]+\.exe$/.test(r.file) || r.file.startsWith(".") || !Number.isSafeInteger(r.size) || r.size <= 0 || r.size > LIMIT || !/^[0-9a-f]{64}$/.test(r.sha256) || typeof r.notes !== "string") {
        throw bad("the description is not correct");
      }
      latest = isNewer(r.version, version) ? r : null;
      return state();
    },
    async install(): Promise<void> {
      if (!latest || !installed) throw new AppError("invalid", "there is nothing to install");
      const { file, size, sha256 } = latest, folder = join(dir, "update"), part = join(folder, `${file}.part`);
      rmSync(folder, { recursive: true, force: true });
      mkdirSync(folder, { recursive: true });
      const hash = createHash("sha256");
      const cut = new AbortController();
      let got = 0, timer: NodeJS.Timeout | undefined;
      const heard = () => { clearTimeout(timer); timer = setTimeout(() => cut.abort(new Error("nothing comes any more")), silence); };
      try {
        progress = 0;
        heard();
        await pipeline(Readable.fromWeb((await load(file, cut.signal)).body as never), async function* (source: AsyncIterable<Uint8Array>) {
          for await (const data of source) {
            heard();
            got += data.length;
            progress = Math.min(99, Math.floor((got / size) * 100));
            if (got > size) throw bad("the file is too long");
            hash.update(data);
            yield data;
          }
        }, createWriteStream(part, { flush: true }), { signal: cut.signal });
        if (got !== size || hash.digest("hex") !== sha256) throw bad("the file is not the signed one");
        renameSync(part, join(folder, file));
      } catch (e) {
        rmSync(folder, { recursive: true, force: true });
        throw e instanceof AppError ? e : new AppError("offline", (e as Error).message);
      } finally {
        clearTimeout(timer);
        progress = null;
      }
      run(join(folder, file));
    },
  };
}
export type Updates = ReturnType<typeof createUpdates>;
