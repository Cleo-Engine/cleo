import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Crash recovery (features/recovery): while a tab has unsaved edits, a copy of them is kept, and a project opening
// after a crash or a reload brings the copies back. What is pinned here: where the copies live (scoped to the
// project, never carried by a duplicate or an export), what an opening brings back (the newest of each document,
// never another open window's), when copies are taken and deleted, and the drafts that keep a provider tab's work
// across a tab switch.

const kv = new Map<string, any>();
vi.mock('@cleo/app-kit/utils/idb', () => ({
  idbGet: async (key: string) => (kv.has(key) ? structuredClone(kv.get(key)) : null),
  idbSet: async (key: string, value: any) => { kv.set(key, structuredClone(value)) },
  idbDelete: async (key: string) => { kv.delete(key) },
  idbKeysByPrefix: async (prefix: string) => [...kv.keys()].filter(k => k.startsWith(prefix)),
}));
vi.mock('cleo', () => ({ Logger: { info: () => {}, warn: () => {}, error: () => {} } }));

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)) },
    removeItem: (k: string) => { m.delete(k) },
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size },
  };
}
(globalThis as any).localStorage = memoryStorage();
(globalThis as any).sessionStorage = memoryStorage();
if (typeof (globalThis as any).window === 'undefined') (globalThis as any).window = new EventTarget();

const { setActiveProjectId } = await import('../src/utils/projectScope');
const { MIGRATABLE_KEYS, recoveryKey, recoveryPrefix } = await import('../src/utils/storageKeys');
const store = await import('../src/features/recovery/recoveryStore');
const journal = await import('../src/features/recovery/recoveryJournal');
const drafts = await import('../src/features/recovery/sessionDrafts');
const { recoverySessionId } = await import('@cleo/app-kit/recovery/session');
const { editorPrefsStore } = await import('../src/features/options/editorPrefs');
const { resetProjectState } = await import('../src/utils/projectLifecycle');
const { KIND_LABEL } = await import('../src/features/engineContextTypes');
const { recoveredList } = await import('../src/features/recovery/recoveryNotice');
type EditorTab = import('../src/features/engineContextTypes').EditorTab;
type RecoveryRecord = import('../src/features/recovery/recoveryStore').RecoveryRecord;

const PID = 'proj1';
const record = (docKey: string, session: string, capturedAt: number, tab: Partial<EditorTab> = {}, payload: unknown = docKey): RecoveryRecord => ({
  v: 1, docKey, session, capturedAt, baseStamp: null, payload,
  tab: { id: `tab-${docKey}`, kind: 'material', title: docKey, ...tab } as EditorTab,
});

beforeEach(() => {
  kv.clear();
  (globalThis as any).localStorage.clear();
  setActiveProjectId(PID);
  editorPrefsStore.set({ recoverUnsavedWork: true });
});

describe('where the copies live', () => {
  it('under the project, and out of what a duplicate or an export carries', () => {
    expect(recoveryKey('scene:main')).toBe(`p:${PID}:cleo_recovery:scene:main`);
    expect(recoveryPrefix('other')).toBe('p:other:cleo_recovery:');
    expect(MIGRATABLE_KEYS.some(k => k.includes('recovery'))).toBe(false);
  });

  it('the launcher finds the projects holding copies in one pass', async () => {
    await store.putRecoveryRecord(record('scene:a', 's', 1), 'alpha');
    await store.putRecoveryRecord(record('material:m', 's', 1), 'beta');
    kv.set('p:gamma:cleo_scene:x', {});
    expect([...(await store.projectsWithRecovery())].sort()).toEqual(['alpha', 'beta']);
    expect(await store.projectHasRecovery('gamma')).toBe(false);
  });
});

describe('what an opening brings back', () => {
  it("the newest copy of each document, never one another open window is still keeping", () => {
    const plan = store.planRecovery([
      record('material:rock', 'gone', 10),
      record('material:rock', 'gone2', 20, {}, 'newer'),
      record('script:s', 'live', 30),
      record('scene:a', 'gone', 5),
      record('scene:b', 'gone', 9),
    ], 'me', new Set(['me', 'live']));
    expect(plan.tabs.map(r => [r.docKey, r.payload])).toEqual([['material:rock', 'newer']]);
    expect(plan.scene?.docKey).toBe('scene:b');
    expect(plan.stale.map(r => r.docKey)).toEqual(['scene:a']);
  });

  it('a last-chance copy wins only when it is newer', () => {
    const merged = store.mergeLastChance(
      [record('script:a', 's', 10, {}, 'stored'), record('script:b', 's', 50, {}, 'stored')],
      [record('script:a', 's', 20, {}, 'typed'), record('script:b', 's', 40, {}, 'older')],
    );
    const by = Object.fromEntries(merged.map(r => [r.docKey, r.payload]));
    expect(by).toEqual({ 'script:a': 'typed', 'script:b': 'stored' });
  });

  it("takes the left-behind copies as this page's own, and deletes them when recovery is off", async () => {
    await store.putRecoveryRecord(record('material:rock', 'crashed', 10), PID);
    const plan = await journal.loadRecovery(PID);
    expect(plan.tabs).toHaveLength(1);
    expect(kv.get(recoveryKey('material:rock', PID)).session, 're-stamped: a second window leaves it alone').toBe(recoverySessionId());

    editorPrefsStore.set({ recoverUnsavedWork: false });
    const off = await journal.loadRecovery(PID);
    expect(off.tabs).toHaveLength(0);
    expect(kv.has(recoveryKey('material:rock', PID))).toBe(false);
  });
});

describe('the journal', () => {
  const tabs: EditorTab[] = [
    { id: 'scene', kind: 'scene', title: 'Main' },
    { id: 't1', kind: 'material', title: 'Rock', materialId: 'rock' },
    { id: 't2', kind: 'script', title: 'Player', scriptId: 'player' },
  ];
  let dirty: Record<string, boolean> = {};
  let busy = false;
  let captures = 0;
  const sources: Record<string, string> = { player: 'class Player {}' };
  let stop: () => void = () => {};

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    dirty = {};
    busy = false;
    captures = 0;
    stop = journal.startRecoveryJournal({
      tabs: () => tabs,
      isDirty: id => !!dirty[id],
      docKeyOf: tab => (tab.kind === 'scene' ? 'scene:main' : tab.kind === 'script' ? `script:${tab.scriptId}` : `material:${tab.materialId}`),
      baseStampOf: () => 7,
      capture: tab => { captures++; return tab.kind === 'script' ? sources[tab.scriptId!] : { of: tab.title }; },
      busy: () => busy,
    });
  });
  afterEach(() => { stop(); vi.useRealTimers(); });

  const edit = (id: string) => { dirty[id] = true; journal.touchRecovery(id); };

  it('copies a dirty tab once its editing settles, and deletes the copy when it comes clean', async () => {
    edit('t1');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(captures, 'a material is heavy: it waits 1.5 s').toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    const stored = kv.get(recoveryKey('material:rock', PID));
    expect(stored).toMatchObject({ docKey: 'material:rock', payload: { of: 'Rock' }, baseStamp: 7, session: recoverySessionId() });

    dirty.t1 = false;
    journal.dropRecovery('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(kv.has(recoveryKey('material:rock', PID))).toBe(false);
  });

  it('waits while busy (Play, a save)', async () => {
    busy = true;
    edit('t2');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(captures).toBe(0);
    busy = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(kv.get(recoveryKey('script:player', PID))?.payload).toBe('class Player {}');
  });

  it('a reload on purpose keeps every dirty tab first, ignoring the wait', async () => {
    busy = true;
    edit('t1');
    edit('t2');
    expect(await journal.flushRecovery()).toBe(true);
    expect(kv.has(recoveryKey('material:rock', PID))).toBe(true);
    expect(kv.has(recoveryKey('script:player', PID))).toBe(true);
  });

  it("discarding deletes this page's copies, never another window's", async () => {
    edit('t1');
    await journal.flushRecovery();
    await store.putRecoveryRecord(record('material:other', 'another-window', 1), PID);
    await journal.discardRecovery(PID);
    expect(kv.has(recoveryKey('material:rock', PID))).toBe(false);
    expect(kv.has(recoveryKey('material:other', PID))).toBe(true);
  });

  it('writes the script buffers still waiting as the page goes, and folds them in at the next open', async () => {
    edit('t2');
    sources.player = 'class Player { typed() {} }';
    window.dispatchEvent(new Event('pagehide'));
    expect(captures, 'synchronously, before any timer').toBe(1);
    const plan = await journal.loadRecovery(PID);
    expect(plan.tabs.find(r => r.docKey === 'script:player')?.payload).toBe('class Player { typed() {} }');
    expect(kv.get(recoveryKey('script:player', PID))?.payload, 'and stored').toBe('class Player { typed() {} }');
  });

  it('turning recovery off deletes the copies kept so far', async () => {
    edit('t1');
    await journal.flushRecovery();
    editorPrefsStore.set({ recoverUnsavedWork: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(kv.has(recoveryKey('material:rock', PID))).toBe(false);
  });

  it('every tab kind says how long it waits', () => {
    expect(Object.keys(journal.RECOVERY_WEIGHT).sort()).toEqual([...Object.keys(KIND_LABEL), 'scene'].filter((k, i, a) => a.indexOf(k) === i).sort());
  });
});

describe('drafts: a provider tab keeps its working copy by asset', () => {
  it('files by asset, an animator or a field by tab', () => {
    expect(drafts.draftKeyOfTab({ id: 't', kind: 'texture', title: 'x', textureId: 'tex' })).toBe('texture:tex');
    expect(drafts.draftKeyOfTab({ id: 't9', kind: 'stateMachine', title: 'x', controllerId: 'c' })).toBe('stateMachine:t9');
    expect(drafts.draftKeyOfTab({ id: 'scene', kind: 'scene', title: 'x' })).toBeNull();
  });

  it('is heard when written, read back after a switch, and forgotten with the project', async () => {
    const heard: string[] = [];
    const off = drafts.onDraftChange(k => heard.push(k));
    const map = drafts.draftMap<{ n: number }>('tileset');
    const copy = { n: 1 };
    map.set('tiles', copy);
    expect(heard).toEqual(['tileset:tiles']);
    expect(drafts.getDraft(drafts.draftKey('tileset', 'tiles'))).toBe(copy);
    await resetProjectState();
    expect(map.get('tiles')).toBeUndefined();
    off();
  });
});

describe('the notice', () => {
  it('names a few tabs and counts the rest', () => {
    expect(recoveredList(['Main'])).toBe('Main');
    expect(recoveredList(['Main', 'Rock'])).toBe('Main and Rock');
    expect(recoveredList(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more');
  });
});
