import { describe, it, expect } from 'vitest'
import type { SpriteStateMachine } from 'cleo'
import {
  ANY_STATE, linkKeyOf, linkLabel, spriteMachineLinks, spriteTransitionLabel, transitionsOfLink,
} from '../src/utils/spriteMachineGraph'

// The sprite machine as its graph draws it: one line per pair of states either way, Any state always the line's first
// end, and a label saying when each way is taken.

const machine = (): SpriteStateMachine => ({
  entry: 'idle',
  states: [{ name: 'idle', clip: 'idle' }, { name: 'run', clip: 'run' }, { name: 'attack', clip: 'attack' }],
  transitions: [
    { from: 'idle', to: 'run', condition: { param: 'speedX', op: 'gt', value: 0.1 } },
    { from: 'run', to: 'idle', condition: { param: 'speedX', op: 'lt', value: 0.1 } },
    { from: ANY_STATE, to: 'attack', condition: { param: 'attack', op: 'trigger' } },
    { from: 'attack', to: 'idle', exitTime: 1 },
    { from: 'attack', to: 'run', exitTime: 0.5, condition: { op: 'or', children: [{ param: 'grounded', op: 'true' }, { param: 'onWall', op: 'false' }] } },
  ],
})

describe('the sprite machine graph', () => {
  it('draws one line per pair of states, both ways on it', () => {
    const links = spriteMachineLinks(machine())
    expect(links.map(l => [l.key, l.forward, l.backward])).toEqual([
      ['idle>run', [0], [1]],
      ['*>attack', [2], []],
      ['attack>idle', [3], []],
      ['attack>run', [4], []],
    ])
  })

  it('keys a line the same from either end, Any state first', () => {
    expect(linkKeyOf('run', 'idle')).toBe(linkKeyOf('idle', 'run'))
    expect(linkKeyOf(ANY_STATE, 'attack')).toBe('*>attack')
    expect(transitionsOfLink(machine(), 'idle>run')).toEqual([0, 1])
  })

  it('says when a transition is taken', () => {
    const m = machine()
    expect(spriteTransitionLabel(m.transitions[0])).toBe('speedX > 0.1')
    expect(spriteTransitionLabel(m.transitions[2])).toBe('attack!')
    expect(spriteTransitionLabel(m.transitions[3])).toBe('at end')
    expect(spriteTransitionLabel(m.transitions[4])).toBe('grounded or not onWall · at 50%')
    expect(spriteTransitionLabel({ from: 'a', to: 'b' })).toBe('always')
    expect(linkLabel(m, spriteMachineLinks(m)[0])).toBe('speedX > 0.1 ⇄ speedX < 0.1')
  })
})
