import { describe, it, expect, beforeEach, vi } from 'vitest';

// Which project Studio opens when it starts (utils/projects.ts initProjects). A fresh launch opens the startup
// project (Options ▸ Project ▸ General ▸ Open at startup), or none: the project selector. A reload reopens the
// project the window was showing, and a launch that asked for a project (or Restart to update) opens that one.

const kv = new Map<string, any>();
vi.mock('@cleo/app-kit/utils/idb', () => ({
  idbGet: async (key: string) => (kv.has(key) ? kv.get(key) : null),
  idbSet: async (key: string, value: any) => { kv.set(key, value) },
  idbDelete: async (key: string) => { kv.delete(key) },
  idbKeysByPrefix: async (prefix: string) => [...kv.keys()].filter(k => k.startsWith(prefix)),
}));
vi.mock('cleo', () => ({ Logger: { info: () => {}, warn: () => {}, error: () => {} } }));
// What deleting a project also clears: not under test here.
vi.mock('../src/utils/textureStore', () => ({ deleteProjectTextures: async () => {}, migrateUnscopedTextures: async () => {} }));
vi.mock('../src/utils/audioStore', () => ({ deleteProjectAudio: async () => {} }));
vi.mock('../src/utils/giBakeStore', () => ({ deleteProjectGiBakes: async () => {} }));
vi.mock('../src/features/saves/playSaves', () => ({ deleteProjectPlaySaves: async () => {} }));
vi.mock('../src/utils/sceneStorage', () => ({ createFreshProjectMeta: () => ({}) }));

/** A Storage stand-in: localStorage outlives a launch, sessionStorage only a reload. */
function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)) },
    removeItem: (k: string) => { m.delete(k) },
    clear: () => m.clear(),
  };
}
const local = memoryStorage();
const session = memoryStorage();
(globalThis as any).localStorage = local;
(globalThis as any).sessionStorage = session;

const projects = await import('../src/utils/projects');
const { initProjects, preferActiveProject, reopenAtNextLaunch, setStartupProject, startupProjectId, wipeProject } = projects;

const record = (id: string, updatedAt: number) => ({ id, name: id.toUpperCase(), createdAt: 1, updatedAt, legacyMigrated: true });

/** A new launch: a new window, with nothing in its session storage. */
const launch = () => { session.clear(); return initProjects(); };

beforeEach(() => {
  kv.clear(); local.clear(); session.clear();
  // B is the most recently used; A was the last one open.
  kv.set('cleo_projects', [record('a', 10), record('b', 20)]);
  local.setItem('cleo_active_project', 'a');
});

describe('the project Studio starts on', () => {
  it('is none without a startup project: the project selector, not the last one open', async () => {
    expect((await launch()).activeId).toBeNull();
  });

  it('is the startup project on a fresh launch', async () => {
    await setStartupProject('b');
    expect((await launch()).activeId).toBe('b');
  });

  it('is the project the window was showing on a reload, whatever the startup project', async () => {
    await setStartupProject('b');
    expect((await launch()).activeId).toBe('b');
    // Another project opened in this window (an in-place switch activates it), then the page reloads.
    await projects.activateProject('a');
    expect((await initProjects()).activeId).toBe('a');
  });

  it('is the project a launch asked for, over the startup project', async () => {
    await setStartupProject('b');
    preferActiveProject('a');
    expect((await launch()).activeId).toBe('a');
    // Only that launch: the next one is back to the startup project.
    expect((await launch()).activeId).toBe('b');
  });

  it('is the project Restart to update closed, once', async () => {
    await setStartupProject('b');
    reopenAtNextLaunch('a');
    expect((await launch()).activeId).toBe('a');
    expect((await launch()).activeId).toBe('b');
  });

  it('ignores a startup project that is gone, and deleting the startup project clears it', async () => {
    await setStartupProject('gone');
    expect((await launch()).activeId).toBeNull();
    await setStartupProject('b');
    await wipeProject('b');
    expect(await startupProjectId()).toBeNull();
    expect((await launch()).activeId).toBeNull();
  });
});
