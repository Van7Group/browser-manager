import { useEffect, useState } from "react";
import type { Desktop, UpdateState } from "@browser-manager/core";
import { ArrowDownToLine, X } from "lucide-react";
import { Row } from "../app/parts.tsx";
import { useApp, type AppState } from "../app/state.tsx";
import { t } from "../i18n/i18n.ts";

/** "Loading", with the part that is already here. */
function useLoading(desktop: Desktop, busy: boolean): string {
  const [part, setPart] = useState<number | null>(null);
  useEffect(() => {
    if (!busy) return setPart(null);
    const timer = setInterval(() => void desktop.updates().then((s) => setPart(s.progress), () => {}), 1000);
    return () => clearInterval(timer);
  }, [desktop, busy]);
  return `${t("upd.loading")}${part === null ? "" : ` ${part}%`}`;
}

export function UpdateRow() {
  const { bm: { desktop }, act, ui } = useApp();
  const [state, setState] = useState<UpdateState | null>(null);
  const [busy, setBusy] = useState(false);
  const text = useLoading(desktop, busy);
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
        ? <button className="set-btn" disabled={busy} onClick={() => void run(() => act(desktop.installUpdate()))}>{busy ? text : t(state.installed ? "upd.do" : "upd.page")}</button>
        : <button className="set-btn" disabled={busy} onClick={() => void check()}>{t("upd.check")}</button>)}
    </Row>
  );
}

const DAY = 24 * 3600_000, OFTEN = 10 * 60_000;
/** Tells about a new version without being asked. Without an answer from the network it stays quiet. It also works when the rest of the window could not start: a new version may repair that. */
export function UpdateBar({ desktop, act, auto, skip = "", onSkip, often = false }: { desktop: Desktop; act: AppState["act"]; auto: boolean; skip?: string; onSkip?: (version: string) => void; often?: boolean }) {
  const [state, setState] = useState<UpdateState | null>(null), [busy, setBusy] = useState(false), [closed, setClosed] = useState("");
  const text = useLoading(desktop, busy);
  useEffect(() => {
    let gone = false, last = -Infinity;
    const look = async () => {
      if (Date.now() - last < (often ? OFTEN : DAY)) return;
      last = Date.now();
      const now = await desktop.updates();
      const next = auto && now.configured && !now.latest ? await desktop.checkUpdate() : now;
      if (!gone) setState(next);
    };
    const quietly = () => void look().catch(() => { last = Date.now() - (often ? OFTEN : DAY) + 6 * OFTEN; }); // no network: again in an hour
    quietly();
    const timer = setInterval(quietly, OFTEN); // the clock is looked at, because a sleeping computer stops the timer
    return () => { gone = true; clearInterval(timer); };
  }, [desktop, auto, often]);
  const version = state?.latest?.version;
  if (!state || !version || version === skip || version === closed) return null;
  return (
    <div className="only-bar"><ArrowDownToLine size={15} /><span className="grow">{`${t("upd.found", { v: version })} ${t("upd.have", { v: state.version })}`}</span>
      <button className="btn small primary" disabled={busy} onClick={() => { setBusy(true); void act(desktop.installUpdate()).finally(() => setBusy(false)); }}>{busy ? text : t(state.installed ? "upd.do" : "upd.page")}</button>
      <button className="tb-icon" aria-label={t("close")} onClick={() => { setClosed(version); onSkip?.(version); }}><X size={14} /></button></div>
  );
}
