import { useEffect, useState } from "react";
import type { AgentsChange, AgentsState } from "@browser-manager/core";
import { Row, Switch } from "../app/parts.tsx";
import { errorText, useApp } from "../app/state.tsx";
import { t } from "../i18n/i18n.ts";

export function Agents() {
  const { bm: { desktop }, act, ui } = useApp();
  const [state, setState] = useState<AgentsState | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void act(desktop.agents()).then((s) => s && setState(s)), [act, desktop]);
  if (!state) return null;

  const change = async (c: AgentsChange) => {
    setBusy(true);
    const next = await act(desktop.setAgents(c));
    setBusy(false);
    if (next) setState(next);
  };
  const allow = async (on: boolean) => {
    if (busy || (on && !(await ui.confirm({ title: t("ai.ask"), text: t("ai.askText"), yes: t("ai.yes") })))) return;
    setKey(null);
    await change({ on });
  };
  const copy = async () => {
    const text = await act(desktop.agentSetup());
    if (text === undefined) return;
    if (await act(desktop.copySecret(text).then(() => true))) ui.toast(t("ai.copied"));
  };
  const renew = async () => {
    if (!(await ui.confirm({ title: t("ai.renewAsk"), text: t("ai.renewText"), yes: t("ai.renewYes") }))) return;
    const next = await act(desktop.newAgentKey());
    if (next) setKey(next);
  };
  return (
    <>
      <h3>{t("ai")}</h3>
      <p className="sub">{t("ai.sub")}</p>
      <div className="set-group">
        <Row name={t("ai.allow")} desc={state.error ? errorText({ code: state.error }) : state.on ? t("ai.on", { port: String(state.port) }) : t("ai.off")}>
          <Switch on={state.on} label={t("ai.allow")} onChange={(on) => void allow(on)} />
        </Row>
      </div>
      <div className={`set-group${state.on ? "" : " off"}`} inert={!state.on}>
        <Row name={t("ai.ext")} desc={t("ai.extText")}><Switch on={state.extension} label={t("ai.ext")} onChange={(extension) => void change({ extension })} /></Row>
        <Row name={t("ai.mcp")} desc={t("ai.mcpText")}><button type="button" className="set-btn" onClick={() => void copy()}>{t("ai.copy")}</button></Row>
        <Row name={t("ai.api")} desc={t("ai.apiText")}><Switch on={state.api} label={t("ai.api")} onChange={(api) => void change({ api })} /></Row>
        <Row name={t("ai.key")} desc={<code>{key ?? "••••••••••••"}</code>}>
          <span className="set-btns">
            <button type="button" className="set-btn" onClick={() => (key ? setKey(null) : void act(desktop.agentKey()).then((k) => k && setKey(k)))}>{t(key ? "ai.hide" : "ai.show")}</button>
            <button type="button" className="set-btn" onClick={() => void renew()}>{t("ai.renew")}</button>
          </span>
        </Row>
      </div>
      {state.on && state.kept.length > 0 && <div className="set-group"><Row name={t("ai.kept")} desc={state.kept.map((id) => `№ ${id}`).join(", ")}><button type="button" className="set-btn" onClick={() => void change({ free: true })}>{t("ai.free")}</button></Row></div>}
      <p className="sub">{t("ai.reopen")}</p>
    </>
  );
}

/** Absent when this copy of the program was built without the ad blocker. */
export function AdblockRow() {
  const { bm: { desktop }, act, ui } = useApp();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => void act(desktop.adblock()).then((v) => setOn(v ?? null)), [act, desktop]);
  if (on === null) return null;
  const change = async (next: boolean) => {
    if (next && !(await ui.confirm({ title: t("ads.ask"), text: t("ads.askText"), yes: t("ads.yes") }))) return;
    await act(desktop.setAdblock(next));
    setOn((await act(desktop.adblock())) ?? null);
  };
  return <Row name={t("ads")} desc={t("ads.text")}><Switch on={on} label={t("ads")} onChange={(v) => void change(v)} /></Row>;
}
