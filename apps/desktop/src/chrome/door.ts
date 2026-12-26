// A private way into a Chrome that is being started. A debugging port would be open to every program on this computer.
import { closeSync, readSync, writeSync } from "node:fs";
import koffi from "koffi";

const kernel32 = koffi.load("kernel32.dll");
const createPipe = kernel32.func("bool __stdcall CreatePipe(_Out_ intptr *read, _Out_ intptr *write, void *security, uint32 size)");
const peek = kernel32.func("bool __stdcall PeekNamedPipe(intptr pipe, void *buffer, uint32 size, void *read, _Out_ uint32 *waiting, void *left)");
/** Node has its own numbers for open files, and only it can give one to a pipe of Windows. */
const toFile = koffi.load(process.execPath).func("int uv_open_osfhandle(intptr handle)");

function pipe() {
  const read = [0], write = [0];
  if (!createPipe(read, write, null, 1 << 20)) throw new Error("Windows did not make a pipe");
  return { read: toFile(read[0]) as number, write: toFile(write[0]) as number, handle: read[0]! };
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export type Door = ReturnType<typeof openDoor>;
export function openDoor() {
  const ask = pipe(), answer = pipe();
  const open = new Set([ask.read, ask.write, answer.read, answer.write]);
  const shut = (...files: number[]) => { for (const f of files) if (open.delete(f)) closeSync(f); };
  const close = () => shut(...open);

  /** Waits without blocking: a thread that reads a silent pipe could never be stopped. */
  async function* answers(end: number): AsyncGenerator<{ id?: number; error?: { message: string } }> {
    const some = Buffer.alloc(65_536);
    let rest = Buffer.alloc(0);
    while (Date.now() < end) {
      const waiting = [0];
      if (!peek(answer.handle, null, 0, null, waiting, null)) throw new Error("Chrome has ended");
      if (!waiting[0]) { await pause(50); continue; }
      rest = Buffer.concat([rest, some.subarray(0, readSync(answer.read, some))]);
      for (let i; (i = rest.indexOf(0)) >= 0; rest = rest.subarray(i + 1)) yield JSON.parse(rest.toString("utf8", 0, i));
    }
    throw new Error("Chrome did not answer");
  }

  return {
    /** Chrome reads from 3 and writes into 4. It also keeps our ends, 5 and 6: when nobody holds them, it closes itself. */
    stdio: ["ignore", "ignore", "ignore", ask.read, answer.write, ask.write, answer.read] as ("ignore" | number)[],
    /** Chrome has its ends now. */
    started: () => shut(ask.read, answer.write),
    /** Chrome forgets extensions given this way when it closes, so they are given at every start. Then the way is closed for good. */
    async load(folders: string[], limit = 90_000): Promise<void> {
      try {
        folders.forEach((path, id) => writeSync(ask.write, `${JSON.stringify({ id, method: "Extensions.loadUnpacked", params: { path } })}\0`));
        const left = new Set(folders.keys());
        for await (const { id, error } of answers(Date.now() + limit)) {
          if (id === undefined || !left.delete(id)) continue;
          if (error) throw new Error(error.message);
          if (!left.size) return;
        }
      } finally {
        close();
      }
    },
    close,
  };
}
