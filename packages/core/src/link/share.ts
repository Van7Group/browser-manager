import { createHmac } from "node:crypto";
import * as check from "../check.ts";
import { NOTE_MAX } from "../noteChange.ts";
import { Secrets } from "../secrets.ts";
import { atomic, type Store } from "../store.ts";
import { AppError, type CredField } from "../types.ts";

/** One workspace with everything in it, as it travels between computers. Passwords are open here: the channel protects them. */
export interface SharedWorkspace extends Mark {
  name: string;
  folders: { id: string; name: string; color: string }[];
  categories: { id: string; folderId: string | null; name: string; color: string; icon: string | null }[];
  profiles: {
    uid: string; email: string; note: string; color: string; kind: string; order: number;
    in: { category: string; assigned: boolean; note: string; color: string; order: number }[];
    creds: { category: string | null; label: string; fields: CredField[] }[];
  }[];
  notes: { title: string; body: string; color: string; pinned: boolean; at: string }[];
}
/** `epoch` grows when the home moves, `version` with every change at home. Clocks are never compared. */
export interface Mark { uid: string; epoch: number; version: number; home: string }

/** A profile that was removed here because its home removed it. */
export interface Gone { id: number; uid: string }

type Row = Record<string, string | number | null>;
const UID = /^[0-9a-f]{32}$/;
const bad = (why: string) => new AppError("invalid", why);
const checkUid = (v: unknown) => { if (typeof v !== "string" || !UID.test(v)) throw bad("uid"); return v; };
const count = (v: unknown) => { if (!Number.isSafeInteger(v) || (v as number) < 0) throw bad("number"); return v as number; };
const listOf = <T>(v: T[], max: number): T[] => { if (!Array.isArray(v) || v.length > max) throw bad("list"); return v; };
const newer = (a: Mark, b: { epoch: number; version: number }) => a.epoch > b.epoch || (a.epoch === b.epoch && a.version > b.version);

/** Data that several computers show. Each workspace is changed only on one of them, its home; `home` is null in the table when that is this one. */
export function createShare(store: Store, key: () => Buffer | null, me: () => string) {
  const { db } = store, secrets = new Secrets(store, key);
  const all = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args) as Row[];
  const one = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as Row | undefined;
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  const find = (uid: string) => {
    const w = one("SELECT * FROM workspaces WHERE uid = ?", uid);
    if (!w) throw new AppError("not-found", "workspace");
    return w;
  };
  const markOf = (w: Row): Mark => ({ uid: String(w.uid), epoch: Number(w.epoch), version: Number(w.version), home: w.home === null ? me() : String(w.home) });
  /** The database itself refuses changes in workspaces of other computers; only here this is switched off, inside one transaction. */
  const applying = <T>(work: () => T): T => atomic(db, () => {
    run("INSERT INTO settings(key, value) VALUES ('link.applying', '1')");
    const result = work();
    run("DELETE FROM settings WHERE key = 'link.applying'");
    return result;
  });

  function content(w: Row): Omit<SharedWorkspace, keyof Mark> {
    const inside = "SELECT id FROM profiles WHERE workspace_id = ?", id = Number(w.id);
    const categories = all(`SELECT * FROM categories WHERE id IN (SELECT category_id FROM profile_categories WHERE profile_id IN (${inside})
      UNION SELECT category_id FROM creds WHERE profile_id IN (${inside})) ORDER BY sort_order, id`, id, id);
    const used = new Set(categories.map((c) => c.folder_id));
    return {
      name: String(w.name),
      folders: all("SELECT * FROM folders ORDER BY sort_order, id").filter((f) => used.has(f.id!)).map((f) => ({ id: String(f.id), name: String(f.name), color: String(f.color) })),
      categories: categories.map((c) => ({ id: String(c.id), folderId: c.folder_id as string | null, name: String(c.name), color: String(c.color), icon: c.icon as string | null })),
      profiles: all("SELECT * FROM profiles WHERE workspace_id = ? ORDER BY sort_order, id", id).map((p) => ({
        uid: String(p.uid), email: String(p.email), note: String(p.note), color: String(p.color), kind: String(p.kind), order: Number(p.sort_order),
        in: all("SELECT * FROM profile_categories WHERE profile_id = ? ORDER BY category_id", p.id!).map((l) => ({
          category: String(l.category_id), assigned: l.assigned === 1, note: String(l.note), color: String(l.color), order: Number(l.sort_order),
        })),
        creds: one("SELECT 1 FROM creds WHERE profile_id = ?", p.id!) ? secrets.list(Number(p.id)).map((c) => ({ category: c.categoryId, label: c.label, fields: c.fields })) : [],
      })),
      notes: all("SELECT * FROM notes WHERE workspace_id = ? ORDER BY id", id).map((n) => ({
        title: String(n.title), body: String(n.body), color: String(n.color), pinned: n.pinned === 1, at: String(n.updated_at),
      })),
    };
  }

  /** Finds or makes the category here. One that came from outside follows its home, an own one is never touched. */
  function categoryHere(c: SharedWorkspace["categories"][number], folders: Map<string, string>, taken: Set<string>, single: boolean): string {
    const id = check.name(c.id, 80), name = check.name(c.name), color = check.color(c.color), icon = check.icon(c.icon);
    const folder = c.folderId === null ? null : (folders.get(c.folderId) ?? null);
    const known = one("SELECT local, made FROM link_categories WHERE remote = ?", id);
    if (known) {
      if (known.made === 1) run("UPDATE categories SET name = ?, color = ?, icon = ?, folder_id = ? WHERE id = ?", name, color, icon, folder, known.local!);
      return String(known.local);
    }
    if (one("SELECT 1 FROM categories WHERE id = ?", id)) return id;
    // Two categories from outside never become one here, even when their names are equal.
    const alike = all("SELECT id, name, folder_id FROM categories").filter((x) => String(x.name).toLowerCase() === name.toLowerCase() && !taken.has(String(x.id)));
    const same = alike.find((x) => x.folder_id === folder) ?? (single ? alike[0] : undefined);
    if (!same) run("INSERT INTO categories(id, folder_id, name, color, icon, sort_order) SELECT ?, ?, ?, ?, ?, coalesce(max(sort_order), 0) + 1 FROM categories", id, folder, name, color, icon);
    const local = String(same?.id ?? id);
    run("INSERT INTO link_categories(remote, local, made) VALUES (?, ?, ?)", id, local, same ? 0 : 1);
    return local;
  }
  function folderHere(f: SharedWorkspace["folders"][number]): string {
    const id = check.name(f.id, 80), name = check.name(f.name);
    if (one("SELECT 1 FROM folders WHERE id = ?", id)) return id;
    const same = all("SELECT id, name FROM folders").find((x) => String(x.name).toLowerCase() === name.toLowerCase());
    if (same) return String(same.id);
    run("INSERT INTO folders(id, name, color, sort_order) SELECT ?, ?, ?, coalesce(max(sort_order), 0) + 1 FROM folders", id, name, check.color(f.color));
    return id;
  }
  const dropUnused = () => run(`DELETE FROM categories WHERE id IN (SELECT local FROM link_categories WHERE made = 1)
    AND id NOT IN (SELECT category_id FROM profile_categories) AND id NOT IN (SELECT category_id FROM creds WHERE category_id IS NOT NULL)`);

  return {
    /** Looks at the workspaces of this computer first and raises the version of the changed ones. */
    list(): Mark[] {
      const secret = key();
      if (!secret) throw new AppError("secrets-locked", "the program is locked");
      return atomic(db, () => all("SELECT * FROM workspaces ORDER BY id").map((w) => {
        if (w.home !== null) return markOf(w);
        const mark = createHmac("sha256", secret).update("link").update(JSON.stringify(content(w))).digest("hex"); // keyed: there are passwords inside
        if (mark === w.mark) return markOf(w);
        run("UPDATE workspaces SET mark = ?, version = version + 1 WHERE id = ?", mark, w.id!);
        return { ...markOf(w), version: Number(w.version) + 1 };
      }));
    },
    /** Who has this workspace now. Quick: nothing is read or counted. */
    home(uid: string): string {
      return markOf(find(uid)).home;
    },
    read(uid: string): SharedWorkspace {
      return atomic(db, () => { const w = find(uid); return { ...markOf(w), ...content(w) }; });
    },
    /** False: this or something newer is here already. `gone` gets the numbers of profiles that are no more. */
    apply(s: SharedWorkspace, gone: (list: Gone[]) => void = () => {}): boolean {
      const mark: Mark = { uid: checkUid(s.uid), epoch: count(s.epoch), version: count(s.version), home: check.name(s.home, 80) };
      const lost: Gone[] = [];
      const done = applying(() => {
        const old = one("SELECT * FROM workspaces WHERE uid = ?", mark.uid);
        if (old && (old.home === null ? mark.epoch <= Number(old.epoch) : !newer(mark, markOf(old)))) return false;
        const home = mark.home === me() ? null : mark.home, name = check.name(s.name);
        if (old) run("UPDATE workspaces SET name = ?, home = ?, epoch = ?, version = ?, mark = '' WHERE id = ?", name, home, mark.epoch, mark.version, old.id!);
        const ws = old ? Number(old.id) : Number(run(`INSERT INTO workspaces(uid, name, home, epoch, version, sort_order)
          SELECT ?, ?, ?, ?, ?, coalesce(max(sort_order), 0) + 1 FROM workspaces`, mark.uid, name, home, mark.epoch, mark.version).lastInsertRowid);

        const folders = new Map(listOf(s.folders, 1000).map((f) => [f.id, folderHere(f)]));
        const taken = new Set<string>(), names = new Map<string, number>(), categories = new Map<string, string>();
        for (const c of listOf(s.categories, 5000)) {
          const known = one("SELECT local FROM link_categories WHERE remote = ? UNION ALL SELECT id FROM categories WHERE id = ?", String(c.id), String(c.id)), name = String(c.name).toLowerCase();
          if (known) taken.add(String(known.local));
          names.set(name, (names.get(name) ?? 0) + 1);
        }
        for (const c of s.categories) {
          const here = categoryHere(c, folders, taken, names.get(String(c.name).toLowerCase()) === 1);
          taken.add(here);
          categories.set(c.id, here);
        }
        const category = (id: string) => { const here = categories.get(id); if (!here) throw bad("unknown category"); return here; };
        const kept = new Set<string>();
        for (const p of listOf(s.profiles, 20_000)) {
          const uid = checkUid(p.uid), before = one("SELECT id, workspace_id FROM profiles WHERE uid = ?", uid);
          if (kept.has(uid) || (before && before.workspace_id !== ws)) throw bad("this profile is somewhere else");
          kept.add(uid);
          if (p.kind !== "google" && p.kind !== "data") throw bad("kind");
          const values = [check.name(p.email, 320, "email"), check.text(p.note, NOTE_MAX, "note"), check.color(p.color), p.kind, Math.trunc(Number(p.order) || 0)];
          if (before) run("UPDATE profiles SET email = ?, note = ?, color = ?, kind = ?, sort_order = ? WHERE id = ?", ...values, before.id!);
          const id = before ? Number(before.id) : Number(run("INSERT INTO profiles(email, note, color, kind, sort_order, uid, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)", ...values, uid, ws).lastInsertRowid);
          run("DELETE FROM profile_categories WHERE profile_id = ?", id);
          for (const l of listOf(p.in, 5000)) {
            run("INSERT INTO profile_categories(profile_id, category_id, assigned, note, color, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
              id, category(l.category), l.assigned ? 1 : 0, check.text(l.note, NOTE_MAX, "note"), check.color(l.color), Math.trunc(Number(l.order) || 0));
          }
          run("DELETE FROM creds WHERE profile_id = ?", id);
          for (const c of listOf(p.creds, 1000)) secrets.save({ profileId: id, categoryId: c.category === null ? null : category(c.category), label: c.label, fields: c.fields });
        }
        for (const p of all("SELECT id, uid FROM profiles WHERE workspace_id = ?", ws)) {
          if (kept.has(String(p.uid))) continue;
          run("DELETE FROM profiles WHERE id = ?", p.id!);
          lost.push({ id: Number(p.id), uid: String(p.uid) });
        }
        run("DELETE FROM notes WHERE workspace_id = ?", ws);
        for (const n of listOf(s.notes, 20_000)) {
          run("INSERT INTO notes(workspace_id, title, body, color, pinned, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            ws, check.text(n.title, 200, "title"), check.text(n.body, 100_000, "text"), check.color(n.color), n.pinned ? 1 : 0, check.text(n.at, 40, "date"));
        }
        dropUnused();
        return true;
      });
      if (lost.length) gone(lost);
      return done;
    },
    /** This computer becomes the home. Gives the new epoch, which makes everything later from the former home too old. */
    take(uid: string): number {
      const epoch = Number(find(uid).epoch) + 1;
      run("UPDATE workspaces SET home = NULL, epoch = ?, mark = '' WHERE uid = ?", epoch, uid);
      return epoch;
    },
    /** Others know a later version than this home itself: it goes on from there. */
    outrun(uid: string, version: number): void {
      run("UPDATE workspaces SET version = ? WHERE uid = ? AND home IS NULL AND version <= ?", count(version) + 1, uid, version);
    },
    /** Where a profile with this name is, without looking at anything else. */
    owner(uid: string): { id: number; workspace: string; home: string } | null {
      const p = one("SELECT p.id, w.uid AS workspace, w.home FROM profiles p JOIN workspaces w ON w.id = p.workspace_id WHERE p.uid = ?", uid);
      return p ? { id: Number(p.id), workspace: String(p.workspace), home: p.home === null ? me() : String(p.home) } : null;
    },
    everyProfile: (): Set<string> => new Set(all("SELECT uid FROM profiles").map((p) => String(p.uid))),
    /** Another computer becomes the home of a workspace of this one. */
    give(uid: string, home: string): Mark {
      const w = find(uid);
      run("UPDATE workspaces SET home = ?, epoch = epoch + 1, mark = '' WHERE uid = ?", home === me() ? null : check.name(home, 80), w.uid!);
      return markOf(find(uid));
    },
    /** Removes workspaces whose home no longer has them. `home` null: of every other computer. Own ones always stay. */
    prune(home: string | null, uids: string[], gone: (list: Gone[]) => void = () => {}): number {
      const lost: Gone[] = [], keep = new Set(uids);
      const removed = applying(() => {
        const old = all("SELECT id, uid FROM workspaces WHERE home IS NOT NULL AND (?1 IS NULL OR home = ?1)", home).filter((w) => !keep.has(String(w.uid)));
        for (const w of old) {
          lost.push(...all("SELECT id, uid FROM profiles WHERE workspace_id = ?", w.id!).map((p) => ({ id: Number(p.id), uid: String(p.uid) })));
          run("DELETE FROM workspaces WHERE id = ?", w.id!);
        }
        dropUnused();
        return old.length;
      });
      if (lost.length) gone(lost);
      return removed;
    },
    /** Other names for own workspaces: a copy restored on a second computer is not the same workspace. */
    renew(uids: string[], label = ""): void {
      atomic(db, () => {
        for (const uid of uids) {
          const w = find(uid);
          if (w.home !== null) continue;
          run("UPDATE profiles SET uid = lower(hex(randomblob(16))) WHERE workspace_id = ?", w.id!);
          run("UPDATE workspaces SET uid = lower(hex(randomblob(16))), name = ?, epoch = 0, version = 0, mark = '' WHERE id = ?", label ? `${String(w.name).slice(0, 40)} (${label.slice(0, 30)})` : w.name!, w.id!);
        }
      });
    },
    /** Own workspaces that were deleted. */
    deleted: (): string[] => all("SELECT uid FROM removed").map((r) => String(r.uid)),
    uidOf(id: number): string {
      const w = one("SELECT uid FROM workspaces WHERE id = ?", id);
      if (!w) throw new AppError("not-found", "workspace");
      return String(w.uid);
    },
    /** Where a profile belongs. */
    profile(id: number): { uid: string; workspace: string; home: string | null } {
      const p = one("SELECT p.uid, w.uid AS workspace, w.home FROM profiles p JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = ?", id);
      if (!p) throw new AppError("not-found", "profile");
      return { uid: String(p.uid), workspace: String(p.workspace), home: p.home as string | null };
    },
    profiles: (workspace: string) => all("SELECT id, uid FROM profiles WHERE workspace_id = ?", find(workspace).id!).map((p) => ({ id: Number(p.id), uid: String(p.uid) })),
  };
}
export type Share = ReturnType<typeof createShare>;
