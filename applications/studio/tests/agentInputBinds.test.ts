import { describe, expect, it } from 'vitest'
import { DEFAULT_INPUT_MAP, cloneInputMap, parseInputMap } from 'cleo'
import { applyActions, parseBind } from '../src/features/agentBridge/inputBinds'

// project {section:"input", actions}: the short binding grammar, and actions added, re-bound and removed as the
// Input panel's own edits make them.

describe('binding strings', () => {
  it('read a key, a mouse button, a pad button for a player, an axis part and the shorthands', () => {
    expect(parseBind('key:Space')).toEqual([{ source: { device: 'key', code: 'Space' } }])
    expect(parseBind('mouse:left')).toEqual([{ source: { device: 'mouse', button: 'left' } }])
    expect(parseBind('pad:a@2')).toEqual([{ source: { device: 'gamepad', button: 'a', player: 1 } }])
    expect(parseBind('key:KeyQ>negative')[0]).toMatchObject({ source: { device: 'key', code: 'KeyQ' }, part: 'negative' })
    const wasd = parseBind('wasd')
    expect(wasd.map(b => [(b.source as any).code, b.part])).toEqual([['KeyW', 'up'], ['KeyS', 'down'], ['KeyA', 'left'], ['KeyD', 'right']])
    const stick = parseBind('stick:left')
    expect(stick.map(b => [(b.source as any).axis, b.part])).toEqual([['leftStickX', 'x'], ['leftStickY', 'y']])
    expect(stick[0].processors?.[0]).toMatchObject({ kind: 'deadzone' })
  })

  it('refuse what is no source, naming what is', () => {
    expect(() => parseBind('key:Spaec')).toThrow(/no key code/)
    expect(() => parseBind('pad:z')).toThrow(/no gamepad button: a, b, x, y/)
    expect(() => parseBind('pad:a@9')).toThrow(/@1 to @4/)
    expect(() => parseBind('keyboard:Space')).toThrow(/devices are key, mouse/)
    expect(() => parseBind('jump')).toThrow(/not a binding/)
  })
})

describe('actions', () => {
  it('add a button with its bindings, re-bind one, add a vector from shorthands, remove one', () => {
    const start = cloneInputMap(DEFAULT_INPUT_MAP)
    const { map, lines } = applyActions(start, [
      { name: 'Dash', bind: ['key:ShiftLeft', 'pad:b'] },
      { name: 'Jump', bind: ['key:KeyJ'] },
      { name: 'Steer', bind: ['arrows', 'stick:right'] },
      { name: 'Zoom', remove: true },
    ])
    const gameplay = map.maps.find(m => m.name === 'Gameplay')!
    const dash = gameplay.actions.find(a => a.name === 'Dash')!
    expect(dash.kind).toBe('button')
    expect(dash.bindings.map(b => b.source)).toEqual([{ device: 'key', code: 'ShiftLeft' }, { device: 'gamepad', button: 'b' }])
    expect(gameplay.actions.find(a => a.name === 'Jump')!.bindings.map(b => (b.source as any).code)).toEqual(['KeyJ'])
    const steer = gameplay.actions.find(a => a.name === 'Steer')!
    expect(steer.kind).toBe('vector')
    expect(steer.bindings).toHaveLength(6)
    expect(gameplay.actions.some(a => a.name === 'Zoom')).toBe(false)
    expect(lines.join('; ')).toMatch(/added Gameplay\/Dash.*updated Gameplay\/Jump.*removed Gameplay\/Zoom/)
    // What it made survives Studio's own load.
    expect(parseInputMap(JSON.parse(JSON.stringify(map)))).toEqual(map)
  })

  it('puts an action in a new map when asked, and refuses a part on a button', () => {
    const { map } = applyActions(cloneInputMap(DEFAULT_INPUT_MAP), [{ name: 'Honk', map: 'Driving', bind: ['key:KeyH'] }])
    expect(map.maps.find(m => m.name === 'Driving')!.actions.map(a => a.name)).toEqual(['Honk'])
    expect(() => applyActions(cloneInputMap(DEFAULT_INPUT_MAP), [{ name: 'Fire2', bind: ['key:KeyF>up'] }])).toThrow(/is a button/)
  })
})
