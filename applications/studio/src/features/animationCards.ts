import type { Animator } from 'cleo'

// What an animation card says, and where the cards go: the eye menu's Animation cards, a small card over each model
// that plays an animation while the application runs (AnimationCardsOverlay.tsx draws them). Plain data in, plain data
// out, so it is tested without a renderer. A card says only what applies to the model now: what it plays, its blend
// while a blend space plays, the layers and actions over it, and a warning only when something is wrong. The full
// readout (every parameter, each value's spread) is the State Machine inspector's (animation/FieldDebugReadout.tsx).

/** What a card reads of an Animator: these alone, so a test can hand it a plain object. */
export type CardAnimator = Pick<Animator,
  'fieldDebug' | 'hasStateMachine' | 'currentStateName' | 'currentAnimation' | 'currentTime' | 'duration' |
  'isBlending' | 'layerNames' | 'layerStateName' | 'layerInfluence' | 'playingActions' | 'reactionKind'>

/** A blend-space clip lighter than this is left off the card: it is not part of what is seen. */
export const MIN_CARD_WEIGHT = 0.01
/** The heaviest clips of a blend shown, at most. */
export const MAX_CARD_WEIGHTS = 4
/** How long state changes are counted over, in ms: more than one in this window is the machine ping-ponging. */
export const FLIP_WINDOW_MS = 1000

/**
 * The state changes an animator made, sampled every frame: a state entered and left between two renders of the card
 * would otherwise go unseen. Counts the changes over the last second and remembers the last one, so a machine
 * bouncing between two states names the pair.
 */
export class FlipHistory {
  private last: string | null | undefined = undefined
  private times: number[] = []
  private lastPair: string | null = null

  sample(state: string | null, now: number): void {
    if (this.last !== undefined && state !== this.last) {
      this.times.push(now)
      this.lastPair = `${this.last ?? 'none'} → ${state ?? 'none'}`
    }
    this.last = state
    while (this.times.length && now - this.times[0] > FLIP_WINDOW_MS) this.times.shift()
  }

  /** State changes in the last second. */
  rate(now: number): number {
    let n = 0
    for (const t of this.times) if (now - t <= FLIP_WINDOW_MS) n++
    return n
  }

  /** The last change, "from → to", or null before any. */
  get pair(): string | null { return this.lastPair }
}

export interface AnimationCard {
  title: string
  /** What plays: the machine's state, or the clip without a machine. */
  playing: string
  /** The clip the state plays, when it plays one clip named otherwise; null when it is a blend or the same name. */
  clip: string | null
  /** Seconds in the state (`2.4s`), or the clip's time over its length (`0.8 / 1.2s`). */
  time: string
  /** Cross-fading into what plays. */
  blending: boolean
  /** A blend space's inputs, by parameter name: only while one plays. */
  axes: { name: string; value: number }[]
  /** A blend space's clips that weigh something, heaviest first: only while one plays. */
  weights: { clip: string; weight: number; dominant: boolean }[]
  /**
   * The layers over the base that show in the pose, with their state (null when it is named as the layer is) and how
   * much they show, 0..1.
   */
  layers: { name: string; state: string | null; weight: number }[]
  /** The actions playing in their slots. */
  actions: { slot: string; clip: string }[]
  /** A physical reaction under way, else null. */
  reaction: string | null
  /** What is wrong, said only while it is. */
  warnings: string[]
}

/** The card of a model that plays an animation, titled `title`, from its animator now. */
export function animationCardOf(title: string, a: CardAnimator, flips: FlipHistory, now: number): AnimationCard {
  const d = a.fieldDebug
  const clipName = a.currentAnimation?.name ?? null
  const machine = a.hasStateMachine && d.stateName !== null
  const playing = machine ? d.stateName! : clipName ?? 'Nothing'
  const time = machine ? `${d.stateTime.toFixed(1)}s`
    : clipName ? `${a.currentTime.toFixed(1)} / ${a.duration.toFixed(1)}s` : ''

  const axes: AnimationCard['axes'] = []
  const weights: AnimationCard['weights'] = []
  if (d.active) {
    if (d.inputs.x && d.rawX !== null) axes.push({ name: d.inputs.x, value: d.rawX })
    if (d.inputs.y && d.rawY !== null) axes.push({ name: d.inputs.y, value: d.rawY })
    const heavy = d.weights.filter(w => w.weight >= MIN_CARD_WEIGHT).sort((x, y) => y.weight - x.weight).slice(0, MAX_CARD_WEIGHTS)
    for (const w of heavy) weights.push({ clip: w.clipName, weight: w.weight, dominant: w.clipName === d.dominant })
  }

  const layers: AnimationCard['layers'] = []
  for (const name of a.layerNames) {
    // A layer at no weight (a weapon's while unarmed) or in its empty state is not part of what is seen.
    const weight = a.layerInfluence(name)
    if (weight < MIN_CARD_WEIGHT) continue
    const state = a.layerStateName(name)
    if (state) layers.push({ name, state: state === name ? null : state, weight })
  }

  const warnings: string[] = []
  if (machine && flips.rate(now) > 1 && flips.pair) warnings.push(`Switching back and forth: ${flips.pair}`)
  if (d.stateWantsField && !d.active) warnings.push('Its blend space is missing: it holds the bind pose')

  const reaction = a.reactionKind === 'ragdoll' ? 'Ragdoll' : a.reactionKind === 'getUp' ? 'Getting up' : null

  return {
    title,
    playing,
    clip: machine && !d.active && clipName && clipName !== playing ? clipName : null,
    time,
    blending: a.isBlending,
    axes,
    weights,
    layers,
    actions: a.playingActions.map(x => ({ slot: x.slot, clip: x.clipName })),
    reaction,
    warnings,
  }
}

/** A node as a card's title reads it. */
interface TitledNode { name: string; nodeType?: string; parent?: TitledNode | null }

/** What a character is made of above its model: the Character, and the Collider a placed one is rooted at. */
const BODY_TYPES = new Set(['character', 'collider'])

/**
 * A card's title: the name the character the model belongs to is placed under (its body's outermost node: a placed
 * character is rooted at its Collider, "Civilian 2", over a Character named as its template's), else the model's own.
 */
export function cardTitleOf(model: TitledNode): string {
  let n = model.parent ?? null
  while (n && n.nodeType !== 'character') n = n.parent ?? null
  if (!n) return model.name
  while (n.parent && BODY_TYPES.has(n.parent.nodeType ?? '')) n = n.parent
  return n.name
}

/**
 * ModelNode.getBoundingBox grows a skinned model's box by this about its centre (a limb may reach outside its bind
 * pose): a card undoes it, to sit over the head rather than well above it.
 */
export const SKINNED_BOX_GROWTH = 1.75

/** Where a card points: the top of a skinned model's bind-pose box, at its centre. */
export function cardAnchorOf(box: { min: ArrayLike<number>; max: ArrayLike<number> }): [number, number, number] {
  const centreY = (box.min[1] + box.max[1]) * 0.5
  return [(box.min[0] + box.max[0]) * 0.5, centreY + (box.max[1] - centreY) / SKINNED_BOX_GROWTH, (box.min[2] + box.max[2]) * 0.5]
}

/** Cards on screen at most: the nearest models'. */
export const MAX_CARDS = 6
/** A card's width, in CSS pixels. */
export const CARD_WIDTH = 200
/** The gap between a card and the head it is over, and the least distance it keeps from the view's edges. */
const CARD_GAP = 8

/** A model's anchor on screen: CSS pixels in the view, its distance, and whether it is in front of the camera. */
export interface CardAnchor { id: string; x: number; y: number; distance: number; inFront: boolean }
export interface PlacedCard { id: string; left: number; top: number; z: number }

/**
 * Where the cards go: the nearest models in front of the camera whose head is in the view across and not below it,
 * `max` at most; each card centred over its head and kept inside the view; a nearer one drawn over a farther one.
 * `heights` are the cards' last measured heights (a card not yet drawn counts as 80 pixels).
 */
export function placeCards(anchors: readonly CardAnchor[], view: { width: number; height: number },
  heights: ReadonlyMap<string, number>, max = MAX_CARDS): PlacedCard[] {
  const shown = anchors
    .filter(a => a.inFront && a.x >= 0 && a.x <= view.width && a.y <= view.height)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, max)
  return shown.map((a, i) => {
    const h = heights.get(a.id) ?? 80
    const left = Math.min(Math.max(a.x - CARD_WIDTH / 2, CARD_GAP), Math.max(CARD_GAP, view.width - CARD_WIDTH - CARD_GAP))
    const top = Math.min(Math.max(a.y - CARD_GAP - h, CARD_GAP), Math.max(CARD_GAP, view.height - h - CARD_GAP))
    return { id: a.id, left: Math.round(left), top: Math.round(top), z: shown.length - i }
  })
}
