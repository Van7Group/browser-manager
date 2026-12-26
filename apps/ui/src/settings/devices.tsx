import { MonitorSmartphone, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { LinkState, Workspace } from "@browser-manager/core";
import { Row } from "../app/parts.tsx";
import { errorCode, errorText, useApp, type AppState } from "../app/state.tsx";
import { Modal, useFirstFocus, useGuard } from "../dialogs/Modal.tsx";
import { t } from "../i18n/i18n.ts";
import { words } from "./words.ts";

const linkError = (e: unknown) => (errorCode(e) === "offline" ? t("link.offline") : errorCode(e) === "port-busy" ? t("link.port") : errorText(e));

function Words({ numbers }: { numbers: number[] }) {
  return <><div className="words">{words(numbers)}</div><p className="faint">{t("link.numbers", { n: numbers.join(" · ") })}</p></>;
}

function Left({ until, over }: { until: number; over: () => void }) {
  const left = () => Math.max(0, Math.ceil((until - Date.now()) / 1000));
  const [s, setS] = useState(left);
  useEffect(() => {
    const timer = setInterval(() => { setS(left()); if (!left()) over(); }, 1000);
    return () => clearInterval(timer);
  }, [until]); // eslint-disable-line -- the time of one code
  return <b>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</b>;
}

function CodeBox({ link }: { link: LinkState }) {
  const { bm: { desktop }, act } = useApp();
  const [over, setOver] = useState("");
  if (link.asking) return (
    <div className="set-group pair" role="alert">
      <p>{t("link.asks", { name: link.asking.name })}</p>
      <Words numbers={link.asking.words} />
      <p>{t("link.differ")}</p>
      <div className="acts"><button className="btn" onClick={() => void act(desktop.linkAllow(false))}>{t("link.refuse")}</button><button className="btn primary" onClick={() => void act(desktop.linkAllow(true))}>{t("link.allow")}</button></div>
    </div>
  );
  if (!link.code) return null;
  const { code, until } = link.code;
  const stop = <button className="btn" onClick={() => void act(desktop.linkCancel())}>{t("cancel")}</button>;
  if (over === code || until <= Date.now()) return <div className="set-group pair"><p>{t("link.over")}</p><div className="acts">{stop}<button className="btn primary" onClick={() => void act(desktop.linkCode())}>{t("link.newCode")}</button></div></div>;
  return (
    <div className="set-group pair">
      <p>{t("link.codeText")}</p>
      <div className="code">{code.replace(/^(.{4})(.{4})$/, "$1 $2")}</div>
      <p>{t("link.address")} <b>{link.addresses.map((a) => `${a}:${link.port}`).join(", ") || t("link.noNet")}</b></p>
      <p>{t("link.left")} <Left until={until} over={() => setOver(code)} />. {t("link.once")}</p>
      <div className="acts">{stop}</div>
    </div>
  );
}

export function Join({ close }: { close: () => void }) {
  const { bm: { desktop }, link, ui } = useApp();
  const [address, setAddress] = useState(""), [code, setCode] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const focus = useFirstFocus<HTMLInputElement>(), waiting = useRef(false);
  waiting.current = busy;
  useGuard(!busy && (address !== "" || code !== ""));
  useEffect(() => () => void (waiting.current && desktop.linkCancel().catch(() => {})), [desktop]); // the window was closed
  const submit = async () => {
    if (!address.trim() || !code.trim()) return setError(t("link.both"));
    setBusy(true);
    setError("");
    try {
      await desktop.linkJoin(address, code);
      waiting.current = false;
      close();
      ui.toast(t("link.joined"));
    } catch (e) {
      setError(linkError(e));
      setBusy(false);
    }
  };
  if (busy && link?.waiting) return (
    <Modal title={t("link.compare")} actions={<button type="button" className="btn" onClick={close}>{t("link.differStop")}</button>}>
      <p>{t("link.compareText", { name: link.waiting.name })}</p>
      <Words numbers={link.waiting.words} />
    </Modal>
  );
  return (
    <Modal title={t("link.join")} onSubmit={submit} actions={<><button type="button" className="btn" onClick={close}>{t("cancel")}</button><button className="btn primary" disabled={busy}>{t(busy ? "link.joining" : "link.joinDo")}</button></>}>
      <p>{t("link.joinText")}</p>
      <label>{t("link.addressOf")}<input ref={focus} className="field" autoComplete="off" spellCheck={false} placeholder="192.168.1.5" aria-label={t("link.addressOf")} value={address} onChange={(e) => setAddress(e.target.value)} /></label>
      <label>{t("link.code")}<input className="field codebox" autoComplete="off" spellCheck={false} maxLength={12} placeholder="XXXX XXXX" aria-label={t("link.code")} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /></label>
      <p className="err" role="alert">{error}</p>
    </Modal>
  );
}

function Address({ close }: { close: () => void }) {
  const { bm: { desktop } } = useApp();
  const [address, setAddress] = useState(""), [error, setError] = useState("");
  const focus = useFirstFocus<HTMLInputElement>();
  useGuard(address !== "");
  const submit = () => desktop.linkAddress(address).then(close, (e) => setError(linkError(e)));
  return (
    <Modal title={t("link.move")} onSubmit={submit} actions={<><button type="button" className="btn" onClick={close}>{t("cancel")}</button><button className="btn primary">{t("ok.save")}</button></>}>
      <p>{t("link.moveText")}</p>
      <label>{t("link.addressOf")}<input ref={focus} className="field" autoComplete="off" spellCheck={false} aria-label={t("link.addressOf")} value={address} onChange={(e) => setAddress(e.target.value)} /></label>
      <p className="err" role="alert">{error}</p>
    </Modal>
  );
}

export function Devices() {
  const app = useApp(), { bm: { desktop }, act, ui, link } = app;
  if (!link) return null;
  const add = () => desktop.linkCode().catch((e) => ui.toast(linkError(e)));
  const forget = async (id: string, name: string) => {
    if (await ui.confirm({ title: t("link.offAsk", { name }), text: [t("link.offText"), link.unfetched ? t("link.offFetch", { n: String(link.unfetched) }) : "", link.pending ? t("link.offPending", { n: String(link.pending) }) : ""].filter(Boolean).join(" "), yes: t("link.off") })) await act(desktop.linkForget(id));
  };
  return (
    <>
      <h3>{t("link")}</h3>
      <p className="sub">{t("link.sub")}</p>
      <div className="set-group">
        <Row name={link.name} desc={t("link.this")}><MonitorSmartphone size={16} /></Row>
        {link.devices.map((d) => (
          <Row key={d.id} name={d.name} desc={t(d.online ? "link.online" : "link.away")}>
            {link.role === "guest" && <button className="set-btn" onClick={() => ui.open((close) => <Address close={close} />)}>{t("link.address2")}</button>}
            <button className="set-btn" onClick={() => void forget(d.id, d.name)}>{t("link.off")}</button>
          </Row>
        ))}
      </div>
      {link.role === "guest" && link.error && <p className="sub err">{linkError({ code: link.error })}</p>}
      {link.role === "guest" && link.pending > 0 && <p className="sub">{t("link.pending", { n: String(link.pending) })}</p>}
      {link.failed.length > 0 && <p className="sub err">{t("link.failed", { ids: link.failed.map((id) => `№ ${id}`).join(", ") })}</p>}
      {link.code || link.asking ? <CodeBox link={link} />
        : link.role !== "guest" && <div className="acts-left">
          <button className="btn primary" onClick={() => void add()}><Plus size={15} />{t("link.add")}</button>
          {link.devices.length === 0 && <button className="btn" onClick={() => ui.open((close) => <Join close={close} />)}>{t("link.join")}</button>}
        </div>}
      {link.role !== "none" && <p className="sub">{t("link.firstOn")}</p>}
    </>
  );
}

export const homeName = (link: LinkState | null, workspace: Workspace) => (workspace.home && link?.names[workspace.home]) || t("link.other");

/** This computer becomes the home. When the present one is silent, the person decides. */
export async function takeHere({ bm: { desktop }, ui, act, link }: AppState, workspace: Workspace): Promise<void> {
  const name = homeName(link, workspace);
  if (!(await ui.confirm({ title: t("link.takeAsk"), text: t("link.takeText", { name }), yes: t("link.take") }))) return;
  try {
    await desktop.takeWorkspace(workspace.id);
  } catch (e) {
    if (errorCode(e) === "offline") return ui.toast(t("link.offline"));
    if (errorCode(e) === "profile-open") return ui.toast(t("link.takeOpen", { name }));
    if (errorCode(e) !== "other-offline") return ui.toast(errorText(e));
    if (!(await ui.confirm({ title: t("link.forceAsk", { name }), text: t("link.forceText", { name }), yes: t("link.force") }))) return;
    if ((await act(desktop.takeWorkspace(workspace.id, true).then(() => true))) === undefined) return;
  }
  ui.toast(t("link.taken"));
}

export function ElsewhereBar() {
  const app = useApp();
  if (app.workspace.home === null) return null;
  return <div className="elsewhere-bar"><span>{t("link.elsewhere", { name: homeName(app.link, app.workspace) })}</span><button className="set-btn" onClick={() => void takeHere(app, app.workspace)}>{t("link.take")}</button></div>;
}
