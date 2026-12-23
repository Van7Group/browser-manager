import koffi from "koffi";

/** The protection of Windows that Chrome uses for the key of a profile: it opens only for this person on this computer. */
export interface Dpapi { protect(data: Buffer): Buffer; unprotect(data: Buffer): Buffer }

const crypt32 = koffi.load("crypt32.dll"), kernel32 = koffi.load("kernel32.dll");
koffi.struct("BM_BLOB", { cbData: "uint32", pbData: "uint8 *" });
const args = "(BM_BLOB *data, void *about, void *extra, void *reserved, void *ask, uint32 flags, _Out_ BM_BLOB *out)";
const lock = crypt32.func(`bool __stdcall CryptProtectData${args}`), unlock = crypt32.func(`bool __stdcall CryptUnprotectData${args}`);
const free = kernel32.func("void * __stdcall LocalFree(void *memory)");
const NO_QUESTIONS = 1;

function run(work: typeof lock, data: Buffer): Buffer {
  const out: { cbData?: number; pbData?: unknown } = {};
  if (!work({ cbData: data.length, pbData: data }, null, null, null, null, NO_QUESTIONS, out)) throw new Error("Windows refused");
  try {
    return Buffer.from(koffi.decode(out.pbData, koffi.array("uint8", out.cbData!, "Typed")) as Uint8Array);
  } finally {
    free(out.pbData);
  }
}
export const dpapi: Dpapi = { protect: (data) => run(lock, data), unprotect: (data) => run(unlock, data) };
