// Asks Windows directly. Starting PowerShell for this every few seconds froze the old program.
import koffi from "koffi";
import type { Proc, Win } from "./processes.ts";

const kernel32 = koffi.load("kernel32.dll"), user32 = koffi.load("user32.dll"), ntdll = koffi.load("ntdll.dll");
const HANDLE = koffi.pointer("BM_HANDLE", koffi.opaque());
koffi.struct("PROCESSENTRY32W", {
  dwSize: "uint32", cntUsage: "uint32", th32ProcessID: "uint32", th32DefaultHeapID: "uintptr", th32ModuleID: "uint32",
  cntThreads: "uint32", th32ParentProcessID: "uint32", pcPriClassBase: "int32", dwFlags: "uint32", szExeFile: koffi.array("char16", 260, "String"),
});
const snapshot = kernel32.func("BM_HANDLE __stdcall CreateToolhelp32Snapshot(uint32 flags, uint32 pid)");
const first = kernel32.func("bool __stdcall Process32FirstW(BM_HANDLE snap, _Inout_ PROCESSENTRY32W *entry)");
const next = kernel32.func("bool __stdcall Process32NextW(BM_HANDLE snap, _Inout_ PROCESSENTRY32W *entry)");
const openProcess = kernel32.func("BM_HANDLE __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)");
const closeHandle = kernel32.func("bool __stdcall CloseHandle(BM_HANDLE handle)");
const query = ntdll.func("int32 __stdcall NtQueryInformationProcess(BM_HANDLE process, int32 what, _Out_ uint8 *buffer, uint32 size, _Out_ uint32 *needed)");
const findWindow = user32.func("BM_HANDLE __stdcall FindWindowExW(BM_HANDLE parent, BM_HANDLE after, str16 className, str16 title)");
const windowPid = user32.func("uint32 __stdcall GetWindowThreadProcessId(BM_HANDLE window, _Out_ uint32 *pid)");
const isVisible = user32.func("bool __stdcall IsWindowVisible(BM_HANDLE window)");
const windowText = user32.func("int32 __stdcall GetWindowTextW(BM_HANDLE window, _Out_ uint16 *text, int32 size)");
const post = user32.func("bool __stdcall PostMessageW(BM_HANDLE window, uint32 message, uintptr w, intptr l)");
void HANDLE;

const PROCESSES = 2, LIMITED = 0x1000, COMMAND_LINE = 60, WM_CLOSE = 0x10, WINDOW_CLASS = "Chrome_WidgetWin_1";
const lines = new Map<number, string>(); // a command line never changes while the process lives

export function chromeProcesses(): Proc[] {
  const snap = snapshot(PROCESSES, 0);
  const entry = { dwSize: koffi.sizeof("PROCESSENTRY32W") } as Record<string, unknown>;
  const pids: number[] = [];
  try {
    if (!first(snap, entry)) throw new Error("Windows did not list the processes");
    do {
      if (String(entry.szExeFile).toLowerCase() === "chrome.exe") pids.push(entry.th32ProcessID as number);
      entry.dwSize = koffi.sizeof("PROCESSENTRY32W");
    } while (next(snap, entry));
  } finally {
    closeHandle(snap);
  }
  for (const pid of lines.keys()) if (!pids.includes(pid)) lines.delete(pid);
  return pids.flatMap((pid) => {
    const commandLine = lines.get(pid) ?? readLine(pid);
    if (commandLine === null) return []; // it has just ended, or belongs to another Windows user
    lines.set(pid, commandLine);
    return [{ pid, commandLine }];
  });
}

function readLine(pid: number): string | null {
  const handle = openProcess(LIMITED, false, pid);
  if (!handle) return null;
  try {
    const buffer = Buffer.alloc(66_000), needed = [0];
    if (query(handle, COMMAND_LINE, buffer, buffer.length, needed) < 0) return null;
    return buffer.toString("utf16le", 16, 16 + buffer.readUInt16LE(0)); // UNICODE_STRING, then its text
  } finally {
    closeHandle(handle);
  }
}

function* windowsOfChrome(): Generator<{ handle: unknown; pid: number }> {
  let handle: unknown = null;
  for (let i = 0; i < 10_000 && (handle = findWindow(null, handle, WINDOW_CLASS, null)); i++) {
    if (!isVisible(handle)) continue;
    const pid = [0];
    windowPid(handle, pid);
    yield { handle, pid: pid[0]! };
  }
}

/** Visible windows with a title. Other programs built on Chromium are here too, their pid tells them apart. */
export function chromeWindows(): Win[] {
  return [...windowsOfChrome()].flatMap(({ handle, pid }) => {
    const text = Buffer.alloc(1024);
    const length = windowText(handle, text, 512);
    return length ? [{ pid, title: text.toString("utf16le", 0, length * 2) }] : [];
  });
}

/** The same as pressing the cross on every window of this process. */
export function closeWindows(pid: number): void {
  for (const w of windowsOfChrome()) if (w.pid === pid) post(w.handle, WM_CLOSE, 0, 0);
}
