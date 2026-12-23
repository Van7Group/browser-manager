import { closeSync, fsyncSync, openSync, renameSync, writeSync } from "node:fs";

/** Either the old content or the new one is on the disk, never a half. */
export function writeSafely(file: string, content: string | Buffer): void {
  const fd = openSync(`${file}.part`, "w", 0o600);
  try {
    writeSync(fd, content as string);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(`${file}.part`, file);
}
