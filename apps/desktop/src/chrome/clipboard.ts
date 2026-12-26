import koffi from "koffi";

const user32 = koffi.load("user32.dll"), kernel32 = koffi.load("kernel32.dll");
const open = user32.func("bool __stdcall OpenClipboard(void *window)"), close = user32.func("bool __stdcall CloseClipboard()"), empty = user32.func("bool __stdcall EmptyClipboard()");
const put = user32.func("void * __stdcall SetClipboardData(uint32 format, void *memory)"), format = user32.func("uint32 __stdcall RegisterClipboardFormatW(str16 name)");
const alloc = kernel32.func("void * __stdcall GlobalAlloc(uint32 flags, size_t size)"), free = kernel32.func("void * __stdcall GlobalFree(void *memory)");
const lock = kernel32.func("void * __stdcall GlobalLock(void *memory)"), unlock = kernel32.func("bool __stdcall GlobalUnlock(void *memory)");
const TEXT = 13, MOVEABLE = 2;

function set(what: number, data: Buffer): void {
  const memory = alloc(MOVEABLE, data.length);
  if (!memory) throw new Error("no memory for the clipboard");
  koffi.encode(lock(memory), koffi.array("uint8", data.length), data);
  unlock(memory);
  if (!put(what, memory)) { // otherwise the memory belongs to Windows now
    free(memory);
    throw new Error("the clipboard did not take it");
  }
}

/** Puts a text into the clipboard so that Windows keeps it neither in the history (Win V) nor in the cloud. */
export function writeSecret(text: string): void {
  if (!open(null)) throw new Error("the clipboard is busy");
  try {
    empty();
    for (const name of ["ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"]) set(format(name), Buffer.alloc(4));
    set(TEXT, Buffer.from(`${text}\0`, "utf16le"));
  } finally {
    close();
  }
}
