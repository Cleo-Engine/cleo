import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'module';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * The tokens Studio signs in to asset sources with (applications/app-kit/desktop/sourceTokens.js): kept for this
 * computer's user in userData/source-tokens.json, each encrypted with the system's key store (Electron's safeStorage,
 * through its async API, faked here), and never written where the system has none. Only a source id and a printable
 * token are taken: both arrive over IPC.
 */

const { createSourceTokens, isSourceId, isToken } = createRequire(import.meta.url)('../applications/app-kit/desktop/sourceTokens.js');

/**
 * A stand-in for safeStorage's async calls: "encrypts" by reversing and tagging, so the file never holds the token as
 * given. `rotated` answers every decryption as one the key store wants sealed again.
 */
const fakeSafeStorage = (available = true, { rotated = false } = {}) => ({
  isAsyncEncryptionAvailable: async () => available,
  encryptStringAsync: async (s: string) => Buffer.from(`enc:${[...s].reverse().join('')}`, 'utf8'),
  decryptStringAsync: async (b: Buffer) => {
    const s = b.toString('utf8');
    if (!s.startsWith('enc:')) throw new Error('not ours');
    return { result: [...s.slice(4)].reverse().join(''), shouldReEncrypt: rotated };
  },
});

const dirs: string[] = [];
const fileIn = () => {
  const dir = mkdtempSync(join(tmpdir(), 'cleo-tokens-'));
  dirs.push(dir);
  return join(dir, 'source-tokens.json');
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('source tokens on the desktop', () => {
  it('keeps a token encrypted and reads it back', async () => {
    const file = fileIn();
    const store = createSourceTokens(file, fakeSafeStorage());
    expect(await store.get('sketchfab')).toBeNull();
    expect(await store.set('sketchfab', 'abc123')).toEqual({ ok: true, persistent: true });
    expect(readFileSync(file, 'utf8')).not.toContain('abc123');
    expect(await store.get('sketchfab')).toBe('abc123');
    // Another session, same file.
    expect(await createSourceTokens(file, fakeSafeStorage()).get('sketchfab')).toBe('abc123');
    expect(store.clear('sketchfab')).toEqual({ ok: true });
    expect(await store.get('sketchfab')).toBeNull();
  });

  it('writes nothing where the system keeps no encrypted secrets', async () => {
    const file = fileIn();
    const store = createSourceTokens(file, fakeSafeStorage(false));
    expect(await store.persistent()).toBe(false);
    expect(await store.set('sketchfab', 'abc123')).toMatchObject({ ok: false, persistent: false });
    expect(existsSync(file)).toBe(false);
    expect(await store.get('sketchfab')).toBeNull();
  });

  it('takes only a source id and a printable token', async () => {
    const store = createSourceTokens(fileIn(), fakeSafeStorage());
    expect(await store.set('../evil', 'abc')).toMatchObject({ ok: false });
    expect(await store.set('sketchfab', 'has space')).toMatchObject({ ok: false });
    expect(await store.set('sketchfab', 'x'.repeat(513))).toMatchObject({ ok: false });
    expect(isSourceId('poly-haven')).toBe(true);
    expect(isSourceId('Sketchfab')).toBe(false);
    expect(isToken('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isToken('')).toBe(false);
  });

  it('reads a token that cannot be decrypted as none', async () => {
    const file = fileIn();
    await createSourceTokens(file, fakeSafeStorage()).set('sketchfab', 'abc123');
    const other = { ...fakeSafeStorage(), decryptStringAsync: async () => { throw new Error('another user'); } };
    expect(await createSourceTokens(file, other).get('sketchfab')).toBeNull();
  });

  it('seals a token again when the key store asks, and still reads it', async () => {
    const file = fileIn();
    await createSourceTokens(file, fakeSafeStorage()).set('sketchfab', 'abc123');
    const before = readFileSync(file, 'utf8');
    let sealed = 0;
    const rotated = fakeSafeStorage(true, { rotated: true });
    const counting = { ...rotated, encryptStringAsync: async (s: string) => { sealed++; return rotated.encryptStringAsync(s); } };
    expect(await createSourceTokens(file, counting).get('sketchfab')).toBe('abc123');
    expect(sealed).toBe(1);
    expect(readFileSync(file, 'utf8')).toBe(before);
  });
});
