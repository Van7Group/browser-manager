import type { ErrorCode } from "@browser-manager/core";

export type CallResult = { ok: true; value: unknown } | { ok: false; code: ErrorCode | "failed"; message: string };

const refuse = (message: string): CallResult => ({ ok: false, code: "invalid", message });

/** Runs one request from the interface. Only listed methods, only from our own window. */
export function createCallHandler<E>(methods: object, isTrusted: (event: E) => boolean) {
  return async (event: E, method: unknown, args: unknown): Promise<CallResult> => {
    if (!isTrusted(event)) return refuse("unknown sender");
    if (typeof method !== "string" || !Object.hasOwn(methods, method) || method.startsWith("on")) return refuse("unknown method");
    if (!Array.isArray(args)) return refuse("arguments must be a list");
    try {
      const run = (methods as Record<string, unknown>)[method] as (...a: unknown[]) => Promise<unknown>;
      return { ok: true, value: await run(...args) };
    } catch (e) {
      const { name, code, message } = e as { name?: string; code?: ErrorCode; message: string };
      if (name === "AppError" && code) return { ok: false, code, message };
      console.error(`${method} failed`, e);
      return { ok: false, code: "failed", message: "Unexpected error" };
    }
  };
}
