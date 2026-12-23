// Asks the program on this computer for commands and carries them out in this profile.
import { PORT, TOKEN } from "./config.js";
import * as page from "./page.js";

const BASE = `http://127.0.0.1:${PORT}/extension`;
const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
let lastTab = null; // where the agent worked last: used when it does not name a tab

async function tabFor({ tab }) {
  for (const id of [tab, lastTab]) {
    if (id == null) continue;
    const found = await chrome.tabs.get(id).catch(() => null);
    if (found) return found;
    if (id === tab) throw new Error("there is no such tab");
  }
  const active = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const any = active[0] ?? (await chrome.tabs.query({ active: true }))[0];
  if (!any) throw new Error("no open tab");
  return any;
}

async function inPage(params, func, ...args) {
  const tab = await tabFor(params);
  const [answer] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args });
  lastTab = tab.id;
  if (!answer?.result) throw new Error("the page did not answer");
  if (answer.result.error) throw new Error(answer.result.error);
  return { tab: tab.id, ...answer.result };
}

const about = (t) => ({ tab: t.id, title: t.title ?? "", url: t.url || t.pendingUrl || "", active: t.active });

const ACTIONS = {
  "tabs.list": async () => ({ tabs: (await chrome.tabs.query({})).map(about) }),
  // In the background: an active tab would raise the window over what the person is doing.
  async "tabs.open"({ url, active }) {
    const tab = await chrome.tabs.create({ url, active: active === true });
    lastTab = tab.id;
    return about(tab);
  },
  async "tabs.activate"({ tab }) {
    lastTab = tab;
    return about(await chrome.tabs.update(tab, { active: true }));
  },
  async "tabs.close"({ tab }) {
    await chrome.tabs.remove(tab);
    if (lastTab === tab) lastTab = null;
    return { closed: tab };
  },
  async "page.text"({ match, host, ...params }) {
    if (match || host) {
      const found = (await chrome.tabs.query({})).find((t) => (host ? URL.parse(t.url ?? "")?.hostname === host : t.url?.includes(match)));
      if (!found) throw new Error("no open tab with this address");
      params.tab = found.id;
    }
    return inPage(params, page.text);
  },
  "page.snapshot": (p) => inPage(p, page.snapshot),
  "page.click": (p) => inPage(p, page.click, p.ref),
  "page.fill": (p) => inPage(p, page.fill, p.ref, p.text),
  "page.scroll": (p) => inPage(p, page.scroll, p.dy),
  "page.key": (p) => inPage(p, page.press, p.key),
  async "page.navigate"(p) {
    const tab = await tabFor(p);
    lastTab = tab.id;
    return about(await chrome.tabs.update(tab.id, { url: p.url }));
  },
  async "page.screenshot"(p) {
    const target = { tabId: (await tabFor(p)).id };
    await chrome.debugger.attach(target, "1.3"); // also works for a tab in the background
    try {
      const { data } = await chrome.debugger.sendCommand(target, "Page.captureScreenshot", { format: "jpeg", quality: 70 });
      return { tab: target.tabId, image: data, type: "image/jpeg" };
    } finally {
      await chrome.debugger.detach(target).catch(() => {});
    }
  },
};

async function carryOut({ id, action, params }) {
  let answer;
  try {
    answer = { id, ok: true, data: await ACTIONS[action](params) };
  } catch (e) {
    answer = { id, ok: false, error: String(e?.message ?? e).slice(0, 500) };
  }
  await fetch(`${BASE}/result`, { method: "POST", headers, body: JSON.stringify(answer) }).catch(() => {});
}

let working = false;
async function work() {
  if (working || !PORT) return;
  working = true;
  for (;;) {
    try {
      const r = await fetch(`${BASE}/poll`, { method: "POST", headers });
      if (!r.ok) await pause(r.status === 401 ? 20_000 : 3000);
      else {
        const { command } = await r.json();
        if (command) void carryOut(command);
      }
    } catch {
      await pause(3000); // the program is closed
    }
  }
}

chrome.alarms.create("wake", { periodInMinutes: 0.5 }); // Chrome puts an idle worker to sleep
chrome.alarms.onAlarm.addListener(() => void work());
chrome.runtime.onStartup.addListener(() => void work());
void work();
