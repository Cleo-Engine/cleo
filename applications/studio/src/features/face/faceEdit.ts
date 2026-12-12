import { parseFaceProfile, type FaceProfile } from 'cleo'

// Edits to a face profile, each a new profile (the old one stays as it was, for undo). Engine-light.

/** A stored profile (a rig's default, an asset's face), or null when it is not one. */
export function parseFaceProfileOrNull(data: unknown): FaceProfile | null {
  return parseFaceProfile(data)
}

/** `profile` with `slot` moving `morphs` (an empty list: bound, moving nothing yet). */
export function withBinding(profile: FaceProfile, slot: string, morphs: [string, number][]): FaceProfile {
  return { ...profile, slots: { ...profile.slots, [slot]: { morphs: morphs.map(([n, w]) => [n, w]) } } }
}

/** `profile` without `slot`. */
export function withoutSlot(profile: FaceProfile, slot: string): FaceProfile {
  const { [slot]: _gone, ...slots } = profile.slots
  return { ...profile, slots }
}

/** `profile` with its blinking (`blink`) or eye movement (`eyes`) on or off. On is the default, so it is not stored. */
export function withLife(profile: FaceProfile, what: 'blink' | 'eyes', on: boolean): FaceProfile {
  const life = { ...(profile.life ?? {}) }
  if (on) delete life[what]
  else life[what] = false
  const { life: _old, ...rest } = profile
  return Object.keys(life).length ? { ...rest, life } : rest
}
