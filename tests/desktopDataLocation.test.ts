import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createRequire } from 'module';

/**
 * Where desktop Studio keeps its data (applications/app-kit/desktop/dataLocation.js): the folder the Windows
 * installer recorded in cleo-studio.ini beside the executable. userData and the default projects folder move
 * into it; an older profile is copied over once; without the file nothing changes.
 */
const dataLocation = createRequire(import.meta.url)('../applications/app-kit/desktop/dataLocation.js') as any;

const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);

/** A packaged app as dataLocation sees it: getPath/setPath over a map, and the command-line switches given. */
function fakeApp(paths: Record<string, string>, { packaged = true, switches = [] as string[] } = {}) {
  const set: Record<string, string> = {};
  return {
    set,
    isPackaged: packaged,
    commandLine: { hasSwitch: (s: string) => switches.includes(s) },
    getPath: (name: string) => set[name] ?? paths[name],
    setPath: (name: string, value: string) => { set[name] = value; },
  };
}

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-data-location-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('desktop data folder: reading cleo-studio.ini', () => {
  it('reads Folder under [Data], in the UTF-16LE the installer writes and in UTF-8', () => {
    const install = join(dir, 'App');
    mkdirSync(install);
    writeFileSync(join(install, 'cleo-studio.ini'), utf16('[Data]\r\nFolder=D:\\Cleo Studio\\Datos ñ\r\n'));
    expect(dataLocation.readDataFolder(install)).toBe('D:\\Cleo Studio\\Datos ñ');
    writeFileSync(join(install, 'cleo-studio.ini'), '\uFEFF[data]\nfolder = \\\\server\\share\\Cleo\n');
    expect(dataLocation.readDataFolder(install)).toBe('\\\\server\\share\\Cleo');
  });

  it('nothing without the file, without the key, or with a path that is not a full one', () => {
    expect(dataLocation.readDataFolder(join(dir, 'missing'))).toBeNull();
    const install = join(dir, 'App');
    mkdirSync(install);
    for (const text of ['[Other]\nFolder=D:\\X\n', '[Data]\nFolder=\n', '[Data]\nFolder=Data\n', '[Data]\nFolder=D:\n', '[Data]\nFolder=D:Data\n', '[Data]\nFolder=\\Data\n']) {
      writeFileSync(join(install, 'cleo-studio.ini'), text);
      expect(dataLocation.readDataFolder(install), text).toBeNull();
    }
  });
});

describe('desktop data folder: applying it', () => {
  const install = () => join(dir, 'App');
  const legacy = () => join(dir, 'Roaming', 'cleo-desktop');
  const data = () => join(dir, 'Data');
  const record = (folder: string) => { mkdirSync(install(), { recursive: true }); writeFileSync(join(install(), 'cleo-studio.ini'), utf16(`[Data]\r\nFolder=${folder}\r\n`)); };
  const appFor = (opts?: Parameters<typeof fakeApp>[1]) => fakeApp({ exe: join(install(), 'Cleo Studio.exe'), userData: legacy() }, opts);

  it('moves userData into the data folder and sets the projects folder, making both', () => {
    record(data());
    const app = appFor();
    const r = dataLocation.apply(app, { env: {} });
    expect(r).toMatchObject({ folder: data(), userData: join(data(), 'User Data'), projects: join(data(), 'Projects'), migrated: false });
    expect(app.set.userData).toBe(join(data(), 'User Data'));
    expect(existsSync(join(data(), 'User Data'))).toBe(true);
    expect(existsSync(join(data(), 'Projects'))).toBe(true);
    expect(dataLocation.projectsDir()).toBe(join(data(), 'Projects'));
  });

  it('changes nothing without the file, in a dev or unpackaged build, or when the harness gives --user-data-dir', () => {
    expect(dataLocation.apply(appFor(), { env: {} })).toBeNull();
    expect(dataLocation.projectsDir()).toBeNull();
    record(data());
    for (const [app, env] of [[appFor({ packaged: false }), {}], [appFor(), { CLEO_DEV: '1' }], [appFor({ switches: ['user-data-dir'] }), {}]] as const) {
      expect(dataLocation.apply(app, { env })).toBeNull();
      expect(app.set.userData).toBeUndefined();
    }
    expect(existsSync(data())).toBe(false);
  });

  it('copies an older profile over once: the projects list, preferences and IndexedDB, not Chromium\'s caches or locks', () => {
    mkdirSync(join(legacy(), 'IndexedDB', 'app_studio_0.indexeddb.leveldb'), { recursive: true });
    writeFileSync(join(legacy(), 'IndexedDB', 'app_studio_0.indexeddb.leveldb', 'CURRENT'), 'MANIFEST-1');
    writeFileSync(join(legacy(), 'projects.json'), '{"projects":["D:\\\\Mine"]}');
    mkdirSync(join(legacy(), 'Local Storage'));
    writeFileSync(join(legacy(), 'Local Storage', 'leveldb'), 'prefs');
    mkdirSync(join(legacy(), 'Cache', 'Cache_Data'), { recursive: true });
    writeFileSync(join(legacy(), 'Cache', 'Cache_Data', 'f_000001'), 'x');
    mkdirSync(join(legacy(), 'GPUCache'));
    writeFileSync(join(legacy(), 'lockfile'), '');
    record(data());
    const r = dataLocation.apply(appFor(), { env: {} });
    expect(r.migrated).toBe(true);
    const ud = join(data(), 'User Data');
    expect(readFileSync(join(ud, 'projects.json'), 'utf8')).toContain('Mine');
    expect(existsSync(join(ud, 'IndexedDB', 'app_studio_0.indexeddb.leveldb', 'CURRENT'))).toBe(true);
    expect(existsSync(join(ud, 'Local Storage', 'leveldb'))).toBe(true);
    for (const skipped of ['Cache', 'GPUCache', 'lockfile']) expect(existsSync(join(ud, skipped)), skipped).toBe(false);
    expect(existsSync(`${ud}.partial`)).toBe(false);
    // The older profile is left as it was, and a second start copies nothing again.
    expect(existsSync(join(legacy(), 'projects.json'))).toBe(true);
    writeFileSync(join(legacy(), 'projects.json'), '{"projects":[]}');
    expect(dataLocation.apply(appFor(), { env: {} }).migrated).toBe(false);
    expect(readFileSync(join(ud, 'projects.json'), 'utf8')).toContain('Mine');
  });

  it('says when the folder cannot be made, and leaves userData alone', () => {
    // A file where the folder should be: mkdir fails as it would on a gone drive.
    writeFileSync(join(dir, 'Blocked'), 'a file');
    record(join(dir, 'Blocked', 'Data'));
    const app = appFor();
    const r = dataLocation.apply(app, { env: {} });
    expect(r.error).toBeTruthy();
    expect(r.folder).toBe(join(dir, 'Blocked', 'Data'));
    expect(app.set.userData).toBeUndefined();
    expect(dataLocation.projectsDir()).toBeNull();
  });
});
