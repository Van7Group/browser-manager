import { randomBytes } from "node:crypto";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, vi } from "vitest";
import { AppError, createLocalApi, openStore, type AgentsChange, type AgentsState, type Api, type Desktop, type LinkState, type OldFolder, type UpdateState, type Place, type RunningProfile, type Store } from "@browser-manager/core";
import { App } from "../src/app/App.tsx";

const stores: Store[] = [];
afterEach(() => {
  cleanup();
  for (const s of stores.splice(0)) s.close();
});

/** The real data layer over a database in memory, with every call recorded. */
export function makeApi(opts: { locked?: boolean } = {}) {
  const store = openStore(":memory:");
  stores.push(store);
  const real = createLocalApi(store, randomBytes(32));
  const api = (opts.locked ? { ...real, ...lockedPart(createLocalApi(store, null)) } : real) as Api;
  const calls: [string, unknown[]][] = [];
  const watched = new Proxy(api, {
    get: (target, name: keyof Api) => (...args: unknown[]) => {
      if (name !== "onChange") calls.push([name, args]);
      return (target[name] as (...a: unknown[]) => unknown)(...args);
    },
  });
  return { api: watched, store, real, calls, called: (name: string) => calls.filter(([n]) => n === name).map(([, a]) => a) };
}
const lockedPart = ({ creds, saveCred }: Api) => ({ creds, saveCred });

export async function seed(api: Api) {
  await api.updateSettings({ lang: "ru", mode: "light", loose: true });
  const mail = await api.createCategory({ name: "Почта" });
  const video = await api.createCategory({ name: "Видео" });
  const make = (name: string, note: string, categoryIds: string[]) => api.createProfile({ workspaceId: 1, email: `${name}@example.com`, note, categoryIds });
  const cora = await make("cora", "третья", [video.id]);
  const bob = await make("bob", "вторая", [mail.id, video.id]);
  const anna = await make("anna", "общая заметка", [mail.id, video.id]);
  await api.setCategoryNote(anna.id, video.id, "заметка для видео");
  await api.saveCred({ profileId: anna.id, categoryId: video.id, label: "Основной", fields: [{ name: "Логин", value: "anna", secret: false }, { name: "Пароль", value: "demo-secret", secret: true }] });
  return { mail, video, anna, bob, cora };
}

/** Stands in for Windows: remembers what was asked and shows what the test says. */
export function makeDesktop() {
  let tell: (list: RunningProfile[]) => void = () => {};
  let list: RunningProfile[] = [];
  const place: Place = { dir: "D:\\Browser Manager\\profiles", ok: true, used: 18e9, free: 412e9, moving: false, left: null };
  const agents: AgentsState = { on: false, port: null, error: null, extension: true, api: false, kept: [] };
  let tellLink: (s: LinkState) => void = () => {};
  const link: LinkState = { role: "none", name: "DESK", addresses: ["192.168.1.5"], port: 17820, code: null, asking: null, waiting: null, devices: [], pending: 0, failed: [], unfetched: 0, fetching: [], names: {}, error: null };
  const setLink = (change: Partial<LinkState>) => act(() => { Object.assign(link, change); tellLink({ ...link }); });
  const desktop = {
    updates: vi.fn(async (): Promise<UpdateState> => ({ configured: false, version: "0.1.0", installed: true, latest: null, progress: null })),
    checkUpdate: vi.fn(async (): Promise<UpdateState> => ({ configured: true, version: "0.1.0", installed: true, latest: null, progress: null })), installUpdate: vi.fn(async () => {}),
    openProfile: vi.fn(async (_: number, __?: boolean) => {}), copySecret: vi.fn(async (_: string) => {}), closeProfile: vi.fn(async (_: number) => {}),
    running: async () => list, avatars: async () => ({}),
    place: vi.fn(async () => ({ ...place })), movePlace: vi.fn(async (_?: { fresh?: boolean; back?: boolean }) => true),
    saveCopy: vi.fn(async () => true), oldFolders: vi.fn(async (): Promise<OldFolder[]> => []), trashFolder: vi.fn(async (_: number) => {}),
    autostart: vi.fn(async (): Promise<boolean | null> => false), setAutostart: vi.fn(async (_: boolean) => {}),
    agents: vi.fn(async (): Promise<AgentsState> => ({ ...agents })),
    setAgents: vi.fn(async (c: AgentsChange): Promise<AgentsState> => ({ ...Object.assign(agents, c, c.free ? { kept: [] } : {}, c.on === undefined ? {} : { port: c.on ? 17840 : null }) })),
    agentKey: vi.fn(async () => "demo-key-1"), newAgentKey: vi.fn(async () => "demo-key-2"), agentSetup: async () => "demo setup",
    adblock: vi.fn(async (): Promise<boolean | null> => null), setAdblock: vi.fn(async (_: boolean) => {}),
    onRunning: (cb: typeof tell) => { tell = cb; return () => {}; },
    link: async () => ({ ...link }), onLink: (cb: typeof tellLink) => { tellLink = cb; return () => {}; },
    linkCode: vi.fn(async () => { setLink({ role: "host", code: { code: "ABCD EFGH", until: Date.now() + 300_000 } }); return { ...link }; }),
    linkCancel: vi.fn(async () => setLink({ code: null, asking: null })), linkAllow: vi.fn(async (_: boolean) => setLink({ code: null, asking: null })),
    linkJoin: vi.fn(async (_: string, __: string) => {}), linkForget: vi.fn(async (_: string) => {}), linkAddress: vi.fn(async (_: string) => {}),
    takeWorkspace: vi.fn(async (_: number, __?: boolean) => {}),
  } satisfies Desktop;
  return { ...desktop, place$: place, setLink, now: (next: RunningProfile[]) => act(() => { list = next; tell(next); }) };
}
export const fails = (code: ConstructorParameters<typeof AppError>[0]) => async () => { throw new AppError(code); };

export async function show(api: Api, desktop: Desktop = makeDesktop()) {
  const user = userEvent.setup();
  const bm = { api, desktop, onSave: () => () => {}, window: { minimize: vi.fn(), maximize: vi.fn(), stay: vi.fn(), close: vi.fn(), onClosing: vi.fn((_: () => void) => () => {}) }, platform: "desktop" as const };
  render(<App bm={bm} />);
  await waitFor(() => { if (!document.querySelector(".side-foot")) throw new Error("not drawn yet"); });
  return { user, bm };
}

export const rows = () => screen.queryAllByRole("listitem").map((r) => r.querySelector("b")!.textContent!.split("@")[0]);
export const row = (name: string) => screen.getByText(`${name}@example.com`, { selector: ".who b" }).closest<HTMLElement>(".row")!;
export const openCategory = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(within(document.querySelector<HTMLElement>(".side-scroll")!).getByRole("button", { name: new RegExp(`^${name}`) }));
  await screen.findByText(name, { selector: ".crumb-title" });
};
