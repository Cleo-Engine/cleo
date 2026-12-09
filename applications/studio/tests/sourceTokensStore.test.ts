import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// The desktop app's store for asset-source tokens (app-kit/desktop/sourceTokens.js), over a stand-in for Electron's
// safeStorage. It uses the async API only: Electron 45 deprecates isEncryptionAvailable / encryptString /
// decryptString, and logs a warning on every call to them.

const require = createRequire(import.meta.url);
const { createSourceTokens } = require(join(__dirname, '..', '..', 'app-kit', 'desktop', 'sourceTokens.js'));

/** safeStorage's async half, "encrypting" by reversing the bytes. The deprecated sync calls throw. */
function fakeSafeStorage(opts: { available?: boolean; reEncrypt?: boolean } = {}) {
  const seal = (s: string) => Buffer.from(Buffer.from(s, 'utf8').reverse());
  const deprecated = () => { throw new Error('deprecated sync safeStorage call'); };
  const calls = { encrypt: 0 };
  return {
    calls,
    isAsyncEncryptionAvailable: async () => opts.available ?? true,
    encryptStringAsync: async (s: string) => { calls.encrypt++; return seal(s); },
    decryptStringAsync: async (b: Buffer) => ({ result: Buffer.from(b).reverse().toString('utf8'), shouldReEncrypt: !!opts.reEncrypt }),
    isEncryptionAvailable: deprecated, encryptString: deprecated, decryptString: deprecated,
  };
}

const dirs: string[] = [];
const tokenFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'cleo-source-tokens-'));
  dirs.push(dir);
  return join(dir, 'source-tokens.json');
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('the desktop source-token store', () => {
  it('keeps a token sealed on disk and reads it back', async () => {
    const file = tokenFile();
    const store = createSourceTokens(file, fakeSafeStorage());
    expect(await store.persistent()).toBe(true);
    expect(await store.set('sketchfab', 'abc123')).toEqual({ ok: true, persistent: true });
    expect(readFileSync(file, 'utf8')).not.toContain('abc123');
    expect(await store.get('sketchfab')).toBe('abc123');
    expect(await store.get('poly-haven')).toBeNull();
  });

  it('writes nothing where the system keeps no encrypted secrets', async () => {
    const store = createSourceTokens(tokenFile(), fakeSafeStorage({ available: false }));
    expect(await store.persistent()).toBe(false);
    expect((await store.set('sketchfab', 'abc123')).ok).toBe(false);
    expect(await store.get('sketchfab')).toBeNull();
  });

  it('seals a token again under a rotated key when reading it asks to', async () => {
    const file = tokenFile();
    const storage = fakeSafeStorage({ reEncrypt: true });
    const store = createSourceTokens(file, storage);
    await store.set('sketchfab', 'abc123');
    expect(storage.calls.encrypt).toBe(1);
    expect(await store.get('sketchfab')).toBe('abc123');
    expect(storage.calls.encrypt).toBe(2);
    expect(await store.get('sketchfab')).toBe('abc123');
  });

  it('refuses ids and tokens it does not take, and forgets a token', async () => {
    const store = createSourceTokens(tokenFile(), fakeSafeStorage());
    expect((await store.set('Not An Id', 'abc')).ok).toBe(false);
    expect((await store.set('sketchfab', 'has space')).ok).toBe(false);
    await store.set('sketchfab', 'abc123');
    expect(store.clear('sketchfab')).toEqual({ ok: true });
    expect(await store.get('sketchfab')).toBeNull();
  });
});
