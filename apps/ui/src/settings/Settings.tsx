import { Bot, MonitorSmartphone, HardDrive, Info, Palette, Search, SlidersHorizontal, X } from "lucide-react";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { UpdateState } from "@browser-manager/core";
import { Row, Switch } from "../app/parts.tsx";
import { useApp } from "../app/state.tsx";
import { LangPicker, ModePicker } from "./pickers.tsx";
import { UpdateRow } from "./updates.tsx";
import { Devices } from "./devices.tsx";
import { AdblockRow, Agents } from "./agents.tsx";
import { AutostartRow, CopyRow, FolderRow, OldFolders, size, usePlace } from "./place.tsx";
import { FrameContext } from "../dialogs/Modal.tsx";
import { t, type Key } from "../i18n/i18n.ts";
import { THEMES } from "../themes/themes.ts";

type Page = "general" | "devices" | "place" | "agents" | "appearance" | "about";
const PAGES: [Key, [Page, Key, ReactNode][]][] = [
  ["set.app", [["general", "set.general", <SlidersHorizontal size={15} />], ["appearance", "set.look", <Palette size={15} />]]],
  ["set.data", [["place", "place", <HardDrive size={15} />], ["devices", "link", <MonitorSmartphone size={15} />], ["agents", "ai", <Bot size={15} />]]],
  ["set.more", [["about", "set.about", <Info size={15} />]]],
];

const Head = ({ title, sub }: { title: Key; sub: Key }) => <><h3>{t(title)}</h3><p className="sub">{t(sub)}</p></>;

export function Settings({ start, close }: { start: Page; close: () => void }) {
  const frame = useContext(FrameContext);
  const [page, setPage] = useState(start);
  const { bm: { hosted } } = useApp();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const Body = { general: General, appearance: Appearance, place: Storage, devices: Devices, agents: Agents, about: About }[page];
  return (
    <div className="dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && frame.close()}>
      <div className="settings-dialog" role="dialog" aria-modal="true" aria-label={t("nav.settings")} tabIndex={-1} ref={box}>
        <nav className="settings-nav" aria-label={t("nav.settings")}>
          <h2>{t("nav.settings")}</h2>
          {(hosted ? PAGES.map(([g, list]) => [g, list.filter(([id]) => id === "appearance" || id === "general")] as const).filter(([, list]) => list.length) : PAGES).map(([group, list]) => (
            <div key={group}>
              <div className="nav-group-label">{t(group)}</div>
              {list.map(([id, name, icon]) => <button key={id} className={`nav-item${page === id ? " active" : ""}`} aria-current={page === id || undefined} onClick={() => setPage(id)}>{icon}{t(name)}</button>)}
            </div>
          ))}
        </nav>
        <div className="settings-body">
          <div className="settings-body-head"><button className="x" aria-label={t("close")} onClick={close}><X size={16} /></button></div>
          <div className="settings-scroll" key={page}><div className="col"><Body /></div></div>
        </div>
      </div>
    </div>
  );
}

function General() {
  const { bm, look, setLook } = useApp();
  return (
    <>
      <Head title="set.general" sub="set.generalSub" />
      <div className="set-group"><Row name={t("set.lang")}><LangPicker className="field pick" /></Row>
        {!bm.hosted && <><AutostartRow />
        <Row name={t("set.tray")} desc={t("set.trayText")}><Switch on={look.tray} label={t("set.tray")} onChange={(tray) => setLook({ tray })} /></Row>
        <AdblockRow /></>}
        {bm.hosted && <UpdateRow />}
      </div>
    </>
  );
}

function Storage() {
  const keeper = usePlace();
  const { place, moving, pick } = keeper;
  const { ui } = useApp();
  const fresh = async () => {
    if (await ui.confirm({ title: t("place.freshAsk"), text: t("place.freshText"), yes: t("place.freshYes") })) await pick({ fresh: true });
  };
  return (
    <>
      <Head title="place" sub="place.sub" />
      <div className="set-group">
        <FolderRow name={t("place.dir")} keeper={keeper} />
        {place?.ok !== false && !moving && place?.used !== null && <Row name={t("place.used")} desc={place ? t("place.sizes", { used: size(place.used!), free: size(place.free!) }) : t("place.count")} />}
        <CopyRow />
      </div>
      <p className="sub">{t(place?.ok === false ? "err.folder-missing" : "place.text")}</p>
      {place?.left && <p className="sub">{t("place.left", { dir: place.left })}</p>}
      {place?.ok === false && <button className="btn" disabled={moving} onClick={() => void fresh()}>{t("place.fresh")}</button>}
      {place?.ok && !moving && <OldFolders key={place.dir} />}
    </>
  );
}

function Appearance() {
  const { look, light, setLook } = useApp();
  const [query, setQuery] = useState("");
  const list = THEMES.filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <Head title="set.look" sub="set.lookSub" />
      <div className="set-group">
        <Row name={t("set.mode")} desc={t("set.modeText")}><ModePicker /></Row>
      </div>
      <div className="theme-tools"><b>{t("set.theme")}</b><div className="head-search"><Search size={14} /><input value={query} placeholder={t("set.themeFind")} aria-label={t("set.themeFind")} onChange={(e) => setQuery(e.target.value)} /></div></div>
      <div className="theme-grid">
        {list.map((x) => {
          const c = light ? x.light : x;
          return (
            <button key={x.id} className={`theme-card${look.theme === x.id ? " active" : ""}`} aria-pressed={look.theme === x.id} onClick={() => setLook({ theme: x.id })}>
              <span className="theme-swatch" style={{ background: c.neutral }}><i style={{ background: c.primary }} /><i style={{ background: c.ink }} /></span><span className="theme-name">{x.name}</span>
            </button>
          );
        })}
        {!list.length && <div className="palette-empty">{t("set.themeNone")}</div>}
      </div>
    </>
  );
}

function About() {
  const { bm: { desktop }, act, look, setLook } = useApp();
  const [updates, setUpdates] = useState<UpdateState | null>(null);
  useEffect(() => void act(desktop.updates()).then((s) => setUpdates(s ?? null)), [act, desktop]);
  return (
    <>
      <Head title="set.about" sub="set.aboutSub" />
      <div className="set-group">
        <Row name={t("set.version")}><span className="count">{updates?.version}</span></Row>
        <UpdateRow />
        {updates?.configured && <Row name={t("upd.auto")} desc={t("upd.autoText")}><Switch on={look.updates} label={t("upd.auto")} onChange={(on) => setLook({ updates: on })} /></Row>}
        <Row name={t("set.where")} desc={t("set.whereText")} />
        <Row name={t("set.license")} desc={t("set.licenseText")} />
      </div>
    </>
  );
}
