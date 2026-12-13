import { describe, expect, it } from 'vitest';
import { sameBytes } from '../src/motion/characterMaterials';

// A Material asset's map already on the page (the file's own it was made from) is drawn from there, not uploaded
// again: found by comparing bytes.

describe('sameBytes', () => {
  it('tells equal maps from different ones, aligned or not, whatever their length', () => {
    const a = new Uint8Array(1027).map((_, i) => (i * 31) & 255);
    expect(sameBytes(a, a.slice())).toBe(true);
    const b = a.slice(); b[600] ^= 1;
    expect(sameBytes(a, b)).toBe(false);
    const c = a.slice(); c[1026] ^= 1;
    expect(sameBytes(a, c)).toBe(false);
    expect(sameBytes(a, a.slice(0, 1026))).toBe(false);
    // An unaligned view compares byte by byte.
    const buf = new Uint8Array(1028); buf.set(a, 1);
    expect(sameBytes(a, buf.subarray(1, 1028))).toBe(true);
    expect(sameBytes(new Uint8Array(0), new Uint8Array(0))).toBe(true);
  });
});
