import { describe, it, expect } from 'vitest'
import {
  CARD_WIDTH, FlipHistory, MAX_CARDS, SKINNED_BOX_GROWTH, animationCardOf, cardAnchorOf, cardTitleOf, placeCards,
  type CardAnchor, type CardAnimator,
} from '../src/features/animationCards'

// The eye menu's Animation cards: a card over each model playing an animation, while the application runs. These pin
// what a card says (only what applies to the model now) and where the cards go; the overlay that draws them needs a
// renderer.

type Debug = CardAnimator['fieldDebug']

function debug(over: Partial<Debug> = {}): Debug {
  return {
    active: false, rawX: null, rawY: null, inputs: { x: null, y: null }, targetX: 0, targetY: 0, probeX: 0, probeY: 0,
    weights: [], dominant: null, phase: 0, previousPhase: null, synced: false, duration: 0,
    stateName: null, stateTime: 0, params: [], stateWantsField: false, ...over,
  }
}

function animator(over: Partial<Omit<CardAnimator, 'fieldDebug'>> & { debug?: Partial<Debug>; layers?: Record<string, [string | null, number]> } = {}): CardAnimator {
  const layers = over.layers ?? {}
  return {
    fieldDebug: debug(over.debug),
    hasStateMachine: over.hasStateMachine ?? false,
    currentStateName: over.debug?.stateName ?? null,
    currentAnimation: over.currentAnimation ?? null,
    currentTime: over.currentTime ?? 0,
    duration: over.duration ?? 0,
    isBlending: over.isBlending ?? false,
    layerNames: Object.keys(layers),
    layerStateName: (l: string) => layers[l]?.[0] ?? null,
    layerInfluence: (l: string) => layers[l]?.[1] ?? 0,
    playingActions: over.playingActions ?? [],
    reactionKind: over.reactionKind ?? null,
  } as unknown as CardAnimator
}

const clip = (name: string) => ({ name }) as CardAnimator['currentAnimation']

describe('what an animation card says', () => {
  it('names the state and the time in it, and the clip it plays when that is named otherwise', () => {
    const card = animationCardOf('Knight', animator({
      hasStateMachine: true, currentAnimation: clip('Sword_Idle'), debug: { stateName: 'Idle', stateTime: 2.43 },
    }), new FlipHistory(), 0)
    expect(card).toMatchObject({ title: 'Knight', playing: 'Idle', clip: 'Sword_Idle', time: '2.4s', blending: false })
    expect(card.axes).toEqual([])
    expect(card.weights).toEqual([])
    expect(card.warnings).toEqual([])
    const same = animationCardOf('Knight', animator({
      hasStateMachine: true, currentAnimation: clip('Idle'), debug: { stateName: 'Idle' },
    }), new FlipHistory(), 0)
    expect(same.clip).toBeNull()
  })

  it('names the clip and its time over its length without a machine', () => {
    const card = animationCardOf('Fan', animator({ currentAnimation: clip('Spin'), currentTime: 0.8, duration: 1.25, isBlending: true }), new FlipHistory(), 0)
    expect(card).toMatchObject({ playing: 'Spin', clip: null, time: '0.8 / 1.3s', blending: true })
  })

  it('shows a blend space by its inputs and the clips that weigh something, heaviest first', () => {
    const card = animationCardOf('Knight', animator({
      hasStateMachine: true,
      debug: {
        stateName: 'Locomotion', active: true, inputs: { x: 'speed', y: 'angle' }, rawX: 3.5, rawY: -12,
        dominant: 'run', weights: [
          { clipName: 'walk', weight: 0.3, phaseOffset: 0 },
          { clipName: 'idle', weight: 0.004, phaseOffset: 0 },
          { clipName: 'run', weight: 0.696, phaseOffset: 0 },
        ],
      },
    }), new FlipHistory(), 0)
    expect(card.axes).toEqual([{ name: 'speed', value: 3.5 }, { name: 'angle', value: -12 }])
    expect(card.weights.map(w => w.clip)).toEqual(['run', 'walk'])
    expect(card.weights[0].dominant).toBe(true)
    expect(card.clip).toBeNull()
  })

  it('lists the layers that show in the pose, the actions, and a reaction', () => {
    const card = animationCardOf('Knight', animator({
      hasStateMachine: true, debug: { stateName: 'Run' },
      layers: { 'Upper body': ['Aim', 1], 'Lean Left': ['Lean Left', 0.35], Pistol: ['Carry', 0], Face: [null, 0] },
      playingActions: [{ slot: 'Attack', clipName: 'Slash' }], reactionKind: 'getUp',
    }), new FlipHistory(), 0)
    // A weapon's layer at no weight while unarmed is not shown; a state named as its layer is said once.
    expect(card.layers).toEqual([{ name: 'Upper body', state: 'Aim', weight: 1 }, { name: 'Lean Left', state: null, weight: 0.35 }])
    expect(card.actions).toEqual([{ slot: 'Attack', clip: 'Slash' }])
    expect(card.reaction).toBe('Getting up')
  })

  it('warns of a machine switching back and forth only while it does, naming the pair', () => {
    const flips = new FlipHistory()
    const a = animator({ hasStateMachine: true, debug: { stateName: 'Walk' } })
    flips.sample('Idle', 0)
    flips.sample('Walk', 100)
    expect(animationCardOf('K', a, flips, 100).warnings).toEqual([])   // one change: the player did something
    flips.sample('Idle', 300)
    flips.sample('Walk', 500)
    expect(animationCardOf('K', a, flips, 500).warnings).toEqual(['Switching back and forth: Idle → Walk'])
    flips.sample('Walk', 2000)
    expect(animationCardOf('K', a, flips, 2000).warnings).toEqual([])  // settled: a second without a change
  })

  it('warns of a blend space that is missing', () => {
    const card = animationCardOf('K', animator({ hasStateMachine: true, debug: { stateName: 'Move', stateWantsField: true } }), new FlipHistory(), 0)
    expect(card.warnings).toEqual(['Its blend space is missing: it holds the bind pose'])
  })

  it('is titled by the character the model belongs to, as it is placed, else by the model', () => {
    const root = { name: 'root', nodeType: 'node', parent: null }
    const npcs = { name: 'NPCs', nodeType: 'node', parent: root }
    // A placed character is rooted at its Collider, over a Character named as its template's.
    const placed = { name: 'Character', nodeType: 'character', parent: { name: 'Civilian 2', nodeType: 'collider', parent: npcs } }
    expect(cardTitleOf({ name: 'Mannequin', nodeType: 'model', parent: placed })).toBe('Civilian 2')
    const knight = { name: 'Knight', nodeType: 'character', parent: root }
    expect(cardTitleOf({ name: 'Body', nodeType: 'model', parent: { name: 'Rig', nodeType: 'node', parent: knight } })).toBe('Knight')
    expect(cardTitleOf({ name: 'Windmill', nodeType: 'model', parent: { name: 'Farm', nodeType: 'node', parent: root } })).toBe('Windmill')
  })
})

describe('where the cards go', () => {
  it('points at the top of the bind pose, undoing the growth of a skinned box', () => {
    // A 1.8 m character standing at the origin, its box grown about its centre (0.9).
    const half = 0.9 * SKINNED_BOX_GROWTH
    expect(cardAnchorOf({ min: [-1, 0.9 - half, -1], max: [1, 0.9 + half, 3] })).toEqual([0, expect.closeTo(1.8, 6), 1])
  })

  const view = { width: 1000, height: 600 }
  const at = (id: string, x: number, y: number, distance: number, inFront = true): CardAnchor => ({ id, x, y, distance, inFront })

  it('keeps the nearest in front of the camera and on screen, the nearest drawn on top', () => {
    const placed = placeCards([
      at('far', 500, 300, 30), at('near', 400, 300, 5), at('behind', 500, 300, 2, false),
      at('left of view', -20, 300, 4), at('below view', 500, 700, 4), at('above view', 500, -50, 8),
    ], view, new Map())
    expect(placed.map(p => p.id)).toEqual(['near', 'above view', 'far'])
    expect(placed[0].z).toBeGreaterThan(placed[2].z)
  })

  it('takes at most the nearest few', () => {
    const many = Array.from({ length: 10 }, (_, i) => at(`m${i}`, 500, 300, 10 - i))
    const placed = placeCards(many, view, new Map())
    expect(placed).toHaveLength(MAX_CARDS)
    expect(placed[0].id).toBe('m9')
  })

  it('centres a card over the head and keeps it inside the view', () => {
    const heights = new Map([['a', 60]])
    expect(placeCards([at('a', 500, 300, 5)], view, heights)[0]).toMatchObject({ left: 500 - CARD_WIDTH / 2, top: 300 - 8 - 60 })
    expect(placeCards([at('a', 10, 20, 5)], view, heights)[0]).toMatchObject({ left: 8, top: 8 })
    expect(placeCards([at('a', 995, 300, 5)], view, heights)[0].left).toBe(1000 - CARD_WIDTH - 8)
  })
})
