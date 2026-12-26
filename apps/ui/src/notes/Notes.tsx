import { Pin, PinOff, Trash2 } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import type { Note } from "@browser-manager/core";
import { ColorPick, PAPERS } from "../app/Marks.tsx";
import { Dots } from "../app/parts.tsx";
import { useApp } from "../app/state.tsx";
import { Modal, useFirstFocus, useGuard } from "../dialogs/Modal.tsx";
import { currentLang, t } from "../i18n/i18n.ts";
import { found } from "../list/matches.ts";
import { SearchBox } from "../list/List.tsx";

const EMPTY = { title: "", body: "", color: "" };
/** A new note that is not saved yet survives a look at another page and a restart. */
function useDraft(workspace: number) {
  const key = `bm.draft.${workspace}`;
  const [form, set] = useState(() => {
    try {
      return { ...EMPTY, ...(JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<typeof EMPTY>) };
    } catch {
      return EMPTY;
    }
  });
  return [form, (next: typeof EMPTY) => {
    set(next);
    try {
      if (next.title || next.body) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch { /* no room: the note is still on the screen */ }
  }] as const;
}

export function NotesPage() {
  const { api, act, ui, workspace, query, remove } = useApp();
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [form, setForm] = useDraft(workspace.id);
  const own = workspace.home === null;
  useEffect(() => {
    let turn = 0, gone = false;
    const load = async () => {
      const mine = ++turn;
      const list = await act(api.notes(workspace.id));
      if (!gone && mine === turn && list) setNotes(list);
    };
    void load();
    const stop = api.onChange((scope) => void ((scope === "notes" || scope === "all") && load()));
    return () => {
      gone = true;
      stop();
    };
  }, [api, act, workspace.id]);

  const add = async () => {
    if (!form.title.trim() && !form.body.trim()) return;
    if (await act(api.createNote({ workspaceId: workspace.id, ...form, title: form.title.trim(), body: form.body.trim() }))) setForm({ title: "", body: "", color: form.color });
  };
  const list = notes?.filter((n) => !query.trim() || found(query, `${n.title} ${n.body}`)) ?? [];
  return (
    <div className="card-main">
      <header className="session-head">
        <span className="crumb-title">{t("nav.notes")}</span><span className="count">{list.length}</span>
        <div className="head-right"><SearchBox hint={t("notes.find")} /></div>
      </header>
      <div className="notes">
        {own && <div className="note-new" onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void add(); } }}>
          <input className="field" value={form.title} maxLength={200} placeholder={t("notes.title")} aria-label={t("notes.title")} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <textarea className="field" rows={2} value={form.body} maxLength={100_000} placeholder={t("notes.hint")} aria-label={t("notes.text")} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          <div className="note-acts"><Dots value={form.color} colors={PAPERS} onPick={(color) => setForm({ ...form, color })} /><span className="grow" /><button className="btn primary" onClick={() => void add()}>{t("ok.save")}</button></div>
        </div>}
        <div className="notes-grid">
          {list.map((n) => (
            <article key={n.id} className="note-card" style={n.color ? ({ "--nc": n.color } as CSSProperties) : undefined}>
              <button type="button" className="note-open" disabled={!own} onClick={() => ui.open((close) => <Edit note={n} close={close} />)}>{n.pinned && <Pin className="pinned" size={13} />}{n.title && <b>{n.title}</b>}<p>{n.body}</p></button>
              <div className="note-acts quiet-acts">
                {own && <>
                  <button className={`tb-icon${n.pinned ? " active" : ""}`} title={t(n.pinned ? "notes.unpin" : "notes.pin")} aria-label={t(n.pinned ? "notes.unpin" : "notes.pin")} onClick={() => void act(api.updateNote(n.id, { pinned: !n.pinned }))}>{n.pinned ? <PinOff size={14} /> : <Pin size={14} />}</button>
                  <ColorPick value={n.color} colors={PAPERS} label={t("notes.color")} onPick={(color) => void act(api.updateNote(n.id, { color }))} />
                  <button className="tb-icon" title={t("delete")} aria-label={t("delete")} onClick={() => void remove("note", n.id, n.title, { title: t("notes.deleteAsk"), text: n.title || n.body.slice(0, 80) })}><Trash2 size={14} /></button>
                </>}
                <span className="grow" /><span className="count">{new Date(n.updatedAt).toLocaleDateString(currentLang())}</span>
              </div>
            </article>
          ))}
        </div>
        {notes && !list.length && <div className="empty">{query.trim() ? t("list.none") : t("notes.empty")}</div>}
      </div>
    </div>
  );
}

function Edit({ note, close }: { note: Note; close: () => void }) {
  const { api, act } = useApp();
  const [title, setTitle] = useState(note.title), [body, setBody] = useState(note.body);
  const text = useFirstFocus<HTMLTextAreaElement>();
  useGuard(title !== note.title || body !== note.body);
  const save = async () => (await act(api.updateNote(note.id, { title, body }))) && close();
  return (
    <Modal wide title={t("note")} onSubmit={save} actions={<><button type="button" className="btn" onClick={close}>{t("cancel")}</button><button className="btn primary">{t("ok.save")}</button></>}>
      <input className="field" value={title} maxLength={200} aria-label={t("notes.title")} placeholder={t("notes.title")} onChange={(e) => setTitle(e.target.value)} />
      <textarea className="field tall" ref={text} value={body} maxLength={100_000} aria-label={t("notes.text")} placeholder={t("notes.text")} onChange={(e) => setBody(e.target.value)} />
    </Modal>
  );
}
