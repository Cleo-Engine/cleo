import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'module';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * The tokens Studio signs in to asset sources with (applications/app-kit/desktop/sourceTokens.js): kept for this
 * computer's user in userData/source-tokens.json, each encrypted with the system's key store (Electron's safeStorage,
 * faked here), and never written where the system has none. Only a source id and a printable token are taken: both
 * arrive over IPC.
 */

const { createSourceTokens, isSourceId, isToken } = createRequire(import.meta.url)('../applications/app-kit/desktop/sourceTokens.js');

/** A stand-in for safeStorage: "encrypts" by reversing and tagging, so the file never holds the token as given. */
const fakeSafeStorage = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (s: string) => Buffer.from(`enc:${[...s].reverse().join('')}`, 'utf8'),
  decryptString: (b: Buffer) => {
    const s = b.toString('utf8');
    if (!s.startsWith('enc:')) throw new Error('not ours');
    return [...s.slice(4)].reverse().join('');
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
  it('keeps a token encrypted and reads it back', () => {
    const file = fileIn();
    const store = createSourceTokens(file, fakeSafeStorage());
    expect(store.get('sketchfab')).toBeNull();
    expect(store.set('sketchfab', 'abc123')).toEqual({ ok: true, persistent: true });
    expect(readFileSync(file, 'utf8')).not.toContain('abc123');
    expect(store.get('sketchfab')).toBe('abc123');
    // Another session, same file.
    expect(createSourceTokens(file, fakeSafeStorage()).get('sketchfab')).toBe('abc123');
    expect(store.clear('sketchfab')).toEqual({ ok: true });
    expect(store.get('sketchfab')).toBeNull();
  });

  it('writes nothing where the system keeps no encrypted secrets', () => {
    const file = fileIn();
    const store = createSourceTokens(file, fakeSafeStorage(false));
    expect(store.persistent()).toBe(false);
    expect(store.set('sketchfab', 'abc123')).toMatchObject({ ok: false, persistent: false });
    expect(existsSync(file)).toBe(false);
    expect(store.get('sketchfab')).toBeNull();
  });

  it('takes only a source id and a printable token', () => {
    const store = createSourceTokens(fileIn(), fakeSafeStorage());
    expect(store.set('../evil', 'abc')).toMatchObject({ ok: false });
    expect(store.set('sketchfab', 'has space')).toMatchObject({ ok: false });
    expect(store.set('sketchfab', 'x'.repeat(513))).toMatchObject({ ok: false });
    expect(isSourceId('poly-haven')).toBe(true);
    expect(isSourceId('Sketchfab')).toBe(false);
    expect(isToken('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isToken('')).toBe(false);
  });

  it('reads a token that cannot be decrypted as none', () => {
    const file = fileIn();
    createSourceTokens(file, fakeSafeStorage()).set('sketchfab', 'abc123');
    const other = { ...fakeSafeStorage(), decryptString: () => { throw new Error('another user'); } };
    expect(createSourceTokens(file, other).get('sketchfab')).toBeNull();
  });
});
