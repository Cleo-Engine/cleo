import { describe, it, expect, beforeEach } from 'vitest'
import { SCULPT_TOOLS, PAINT_TOOLS, MODES, toolForKey, modeForKey } from '../src/features/landscape/landscapeTools'
import { KEY_ACTIONS, keyConflicts } from '../src/features/keymap/studioKeymap'
import {
  getBrush, setBrush, activeStrength, setActiveStrength, strengthSpec, resetBrushForTests, subscribeBrush,
} from '../src/features/landscape/landscapeBrushStore'

// The landscape tool catalog and brush store: every sculpt tool the engine offers is reachable, no two
// tools in a mode share a key, and strength is remembered per tool.

describe('landscape tool catalog', () => {
  it('offers every engine sculpt tool', () => {
    expect(SCULPT_TOOLS.map(t => t.id).sort()).toEqual(
      ['erode', 'flatten', 'hydro', 'lower', 'noise', 'raise', 'ramp', 'setHeight', 'smooth', 'stamp', 'terrace'])
  })

  it('keys every mode and tool from the keymap, with no two of them clashing', () => {
    const ids = new Set(KEY_ACTIONS.map(a => a.id))
    for (const t of [...MODES, ...SCULPT_TOOLS, ...PAINT_TOOLS]) if (t.keyAction) expect(ids.has(t.keyAction), t.id).toBe(true)
    for (const t of [...MODES, ...SCULPT_TOOLS, ...PAINT_TOOLS]) if (t.keyAction) expect(keyConflicts().get(t.keyAction), t.id).toBeUndefined()
  })

  it('resolves keys per mode, by where the key is', () => {
    const press = (code: string, key = '') => ({ code, key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false })
    expect(toolForKey('sculpt', press('Digit3', '3'))).toBe('smooth')
    expect(toolForKey('paint', press('Digit2', '2'))).toBe('erase')
    expect(toolForKey('foliage', press('Digit1', '1'))).toBeUndefined()
    expect(modeForKey(press('KeyW', 'w'))).toBe('paint')
    // AZERTY's digit row types symbols: the key is still where it sits.
    expect(toolForKey('sculpt', press('Digit1', '&'))).toBe('raise')
    expect(modeForKey({ ...press('KeyW', 'W'), shiftKey: true })).toBeUndefined()
  })
})

describe('landscape brush store', () => {
  beforeEach(() => resetBrushForTests())

  it('remembers strength per tool', () => {
    setBrush({ mode: 'sculpt', sculptTool: 'raise' })
    setActiveStrength(20)
    setBrush({ sculptTool: 'smooth' })
    expect(activeStrength()).toBe(strengthSpec('smooth').initial)
    setActiveStrength(0.9)
    setBrush({ sculptTool: 'raise' })
    expect(activeStrength()).toBe(20)
  })

  it('clamps strength to the tool range', () => {
    setBrush({ mode: 'paint', paintTool: 'paint' })
    setActiveStrength(99)
    expect(activeStrength()).toBe(strengthSpec('paint').max)
  })

  it('does not notify on a no-op patch, and replaces the snapshot on a real one', () => {
    let calls = 0
    const off = subscribeBrush(() => calls++)
    const before = getBrush()
    setBrush({ radius: before.radius })
    expect(calls).toBe(0)
    setBrush({ radius: before.radius + 1 })
    expect(calls).toBe(1)
    expect(getBrush()).not.toBe(before)
    off()
  })
})
