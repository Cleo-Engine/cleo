// A Creator mode's open projects, as tabs (core/useCreatorAsset.tsx): the library assets open in it, in tab order,
// the one shown, and the drafts edited since they were made (closing one of those asks first). Pure, so tested
// without a page; kept per mode in localStorage.

export interface DocTabs {
  /** Asset ids, in tab order. */
  open: string[];
  /** The tab shown; null only while there are no tabs. */
  active: string | null;
  /** Drafts changed since they were made: closing one asks to save or discard it. */
  edited: string[];
}

export const emptyTabs = (): DocTabs => ({ open: [], active: null, edited: [] });

const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x))] : []);

/** Stored tabs read back, cleaned; null when nothing (or nothing usable) was stored. */
export function readTabs(raw: unknown): DocTabs | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const open = strings(r.open);
  if (!open.length) return null;
  const active = typeof r.active === 'string' && open.includes(r.active) ? r.active : open[0];
  return { open, active, edited: strings(r.edited).filter(id => open.includes(id)) };
}

/** `id` shown: its tab if open, else a new tab right after the shown one (or at the end). */
export function focusTab(t: DocTabs, id: string): DocTabs {
  if (t.open.includes(id)) return t.active === id ? t : { ...t, active: id };
  const at = t.active ? t.open.indexOf(t.active) + 1 : t.open.length;
  const open = [...t.open.slice(0, at), id, ...t.open.slice(at)];
  return { ...t, open, active: id };
}

/** `id`'s tab closed. The shown one closing hands over to its right-hand neighbour, else its left. */
export function closeTab(t: DocTabs, id: string): DocTabs {
  const i = t.open.indexOf(id);
  if (i < 0) return t;
  const open = t.open.filter(x => x !== id);
  const active = t.active !== id ? t.active : (open[i] ?? open[i - 1] ?? null);
  return { open, active, edited: t.edited.filter(x => x !== id) };
}

/** A tab marked edited (or not). */
export function markEdited(t: DocTabs, id: string, edited = true): DocTabs {
  const has = t.edited.includes(id);
  if (has === edited || !t.open.includes(id)) return t;
  return { ...t, edited: edited ? [...t.edited, id] : t.edited.filter(x => x !== id) };
}

/** The tabs whose assets still exist (another window deleted one, a draft discarded elsewhere). */
export function keepExisting(t: DocTabs, exists: (id: string) => boolean): DocTabs {
  let next = t;
  for (const id of t.open) if (!exists(id)) next = closeTab(next, id);
  return next;
}

/** A draft's name for a start ("Oak", "Copy of Grass"), unique among `taken` ("Oak 2"). */
export function draftName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map(n => n.toLowerCase()));
  const stem = base.trim() || 'Untitled';
  let name = stem;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem} ${n}`;
  return name;
}
