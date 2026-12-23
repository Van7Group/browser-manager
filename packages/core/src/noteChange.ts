import { AppError } from "./types.ts";

export const NOTE_MAX = 20_000;

/** Guards against losing a note by accident: emptying it has to be meant. */
export function noteChange(before: string, after: string, clear: boolean): void {
  if (before && !after && !clear) throw new AppError("note-clear-confirm");
}
