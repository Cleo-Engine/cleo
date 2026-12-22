import { describe, it, expect } from 'vitest';
import { fitNumber, splitLayoutClasses, stepValue, typedNumber } from '../src/ui/fitNumber';

// Number fields: a value too long for its box is shortened rather than cut off, an arrow step lands on a clean number,
// and a caller's classes still size the box once it also holds the arrows.

describe('fitNumber', () => {
  it('shows the precision, trailing zeros dropped, when it fits', () => {
    expect(fitNumber(1.5, 2)).toBe('1.5');
    expect(fitNumber(0.30000000000000004, 2)).toBe('0.3');
    expect(fitNumber(-12.345, 2, 8)).toBe('-12.35');
    expect(fitNumber(NaN, 2)).toBe('0');
  });

  it('drops decimals, then goes to exponent form, before anything is cut off', () => {
    expect(fitNumber(123456.789, 2, 9)).toBe('123456.79');
    expect(fitNumber(123456.789, 2, 7)).toBe('123457');
    expect(fitNumber(123456.789, 2, 5)).toBe('1.2e5');
    expect(fitNumber(-123456.789, 2, 5)).toBe('-1e5');
    expect(fitNumber(1e21, 2, 6)).toBe('1e21');
  });
});

describe('stepValue', () => {
  it('steps by the field step without float noise, clamped', () => {
    expect(stepValue(0.2, 1, 0.1)).toBe(0.3);
    expect(stepValue(0.137, 1, 0.1)).toBe(0.237);
    expect(stepValue(5, -1, undefined)).toBe(4);
    expect(stepValue(0.95, 1, 0.1, 0, 1)).toBe(1);
    expect(stepValue(0, -1, 1, 0)).toBe(0);
    expect(stepValue(NaN, 1, 2)).toBe(2);
  });
});

describe('typedNumber', () => {
  it('reads what is typed so far, and an emptied box as 0 only where 0 is allowed', () => {
    expect(typedNumber('1.5')).toBe(1.5);
    expect(typedNumber('0', 0.001)).toBe(0);
    expect(typedNumber('')).toBe(0);
    expect(typedNumber('', 0, 10)).toBe(0);
    expect(typedNumber('', 0.001)).toBeUndefined();
    expect(typedNumber('', undefined, -1)).toBeUndefined();
  });
});

describe('splitLayoutClasses', () => {
  it('sends sizing and placement to the box and the rest to the input', () => {
    expect(splitLayoutClasses('px-1 py-0.5 text-ui-sm w-[52px]')).toEqual(['w-[52px]', 'px-1 py-0.5 text-ui-sm']);
    expect(splitLayoutClasses('flex-1 min-w-0 ml-auto text-right sm:w-20 !mt-1 min-h-0')).toEqual(['flex-1 min-w-0 ml-auto sm:w-20 !mt-1', 'text-right min-h-0']);
    expect(splitLayoutClasses(undefined)).toEqual(['', '']);
  });
});
