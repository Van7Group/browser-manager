export interface Command { id: string; action: string; params: object }
interface Waiting extends Command { profile: number; done(data: unknown): void; fail(e: Error): void }

const ALIVE = 45_000; // an extension asks at least every 20 seconds, a sleeping one is woken every 30

/** Commands for extensions. Each profile has its own line. */
export function createQueue() {
  const lines = new Map<number, Waiting[]>();
  const taken = new Map<string, Waiting>();
  const polls = new Map<number, Set<() => void>>();
  const seen = new Map<number, number>();
  let last = 0;

  const next = (profile: number): Command | null => {
    const w = lines.get(profile)?.shift();
    if (!w) return null;
    taken.set(w.id, w);
    return { id: w.id, action: w.action, params: w.params };
  };

  return {
    connected: (profile: number) => Date.now() - (seen.get(profile) ?? -Infinity) < ALIVE,

    send(profile: number, action: string, params: object, limit = 30_000): Promise<unknown> {
      return new Promise((resolve, reject) => {
        const drop = () => {
          clearTimeout(timer);
          taken.delete(w.id);
          lines.set(profile, (lines.get(profile) ?? []).filter((x) => x !== w));
        };
        const w: Waiting = {
          id: `c${++last}`, profile, action, params,
          done: (data) => (drop(), resolve(data)),
          fail: (e) => (drop(), reject(e)),
        };
        // Taken out of the line: a click must not happen a minute later, when nobody expects it.
        const timer = setTimeout(() => w.fail(new Error("the profile did not answer in time")), limit);
        lines.set(profile, [...(lines.get(profile) ?? []), w]);
        [...(polls.get(profile) ?? [])][0]?.();
      });
    },

    async poll(profile: number, wait: number, cut?: AbortSignal): Promise<Command | null> {
      seen.set(profile, Date.now());
      const now = next(profile);
      if (now || wait <= 0) return now;
      const waiting = polls.get(profile) ?? new Set();
      polls.set(profile, waiting);
      await new Promise<void>((resolve) => {
        const end = () => {
          clearTimeout(timer);
          waiting.delete(end);
          cut?.removeEventListener("abort", end);
          resolve();
        };
        const timer = setTimeout(end, wait);
        cut?.addEventListener("abort", end);
        waiting.add(end);
      });
      if (cut?.aborted) return null;
      seen.set(profile, Date.now());
      return next(profile);
    },

    result(profile: number, id: unknown, ok: boolean, data: unknown): void {
      const w = taken.get(String(id));
      if (!w || w.profile !== profile) return;
      if (ok) w.done(data);
      else w.fail(new Error(String(data ?? "failed").slice(0, 500)));
    },
  };
}
export type Queue = ReturnType<typeof createQueue>;
