import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBackendPreference, writeBackendPreference } from '../src/renderer/backendPreference';

function storage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  });
  return map;
}

describe('the render API preference', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is WebGPU until this machine is set to WebGL 2', () => {
    storage();
    expect(readBackendPreference()).toBe('webgpu');
    writeBackendPreference('webgl2');
    expect(readBackendPreference()).toBe('webgl2');
  });

  it('keeps no key for the default', () => {
    const map = storage({ cleo_renderer_backend: 'webgl2' });
    writeBackendPreference('webgpu');
    expect(map.size).toBe(0);
    expect(readBackendPreference()).toBe('webgpu');
  });

  it('reads a choice stored when WebGL 2 was the default', () => {
    storage({ cleo_renderer_backend: 'webgpu' });
    expect(readBackendPreference()).toBe('webgpu');
  });

  it('asks for WebGPU where storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('denied'); } });
    expect(readBackendPreference()).toBe('webgpu');
  });
});
