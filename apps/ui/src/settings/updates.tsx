import { useEffect, useState } from "react";
import type { UpdateState } from "@browser-manager/core";
import { ArrowDownToLine, X } from "lucide-react";
import { Row } from "../app/parts.tsx";
import { useApp } from "../app/state.tsx";
import { t } from "../i18n/i18n.ts";

export function UpdateRow() {
  const { bm: { desktop }, act, ui } = useApp();
  const [state, setState] = useState<UpdateState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void act(desktop.updates()).then((s) => setState(s ?? null)), [act, desktop]);
  if (!state) return null;
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    await work();
    setBusy(false);
  };
  const check = () => run(async () => {
    const next = await act(desktop.checkUpdate());
    if (next) setState(next);
    if (next && !next.latest) ui.toast(t("upd.none"));
  });
  return (
    <Row name={t("upd")} desc={!state.configured ? t("upd.off") : state.latest ? `${t("upd.found", { v: state.latest.version })} ${state.latest.notes}` : t("upd.text")}>
      {state.configured && (state.latest
        ? <button className="set-btn" disabled={busy} onClick={() => void run(() => act(desktop.installUpdate()))}>{t(busy ? "upd.loading" : state.installed ? "upd.do" : "upd.page")}</button>
        : <button className="set-btn" disabled={busy} onClick={() => void check()}>{t("upd.check")}</button>)}
    </Row>
  );
}

/** Tells about a new version without being asked. Without an answer from the network it stays quiet. */
export function UpdateBar() {
  const { bm: { desktop }, act } = useApp();
  const [state, setState] = useState<UpdateState | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    const look = async () => {
      const now = await desktop.updates();
      const next = now.configured && !now.latest ? await desktop.checkUpdate() : now;
      if (!gone) setState(next);
    };
    void look().catch(() => {});
    const timer = setInterval(() => void look().catch(() => {}), 10 * 60_000);
    return () => { gone = true; clearInterval(timer); };
  }, [desktop]);
  if (!state?.latest) return null;
  return (
    <div className="only-bar"><ArrowDownToLine size={15} /><span className="grow">{t("upd.found", { v: state.latest.version })}</span>
      <button className="btn small primary" disabled={busy} onClick={() => { setBusy(true); void act(desktop.installUpdate()).finally(() => setBusy(false)); }}>{t(busy ? "upd.loading" : state.installed ? "upd.do" : "upd.page")}</button>
      <button className="tb-icon" aria-label={t("close")} onClick={() => setState(null)}><X size={14} /></button></div>
  );
}
