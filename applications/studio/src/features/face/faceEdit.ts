import { FACE_SLOT_GROUPS, parseFaceProfile, type FaceProfile } from 'cleo'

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

/** `profile` with its eyes turned by `gaze` (undefined: by their bones where the skeleton has eye bones). */
export function withGaze(profile: FaceProfile, gaze: 'bones' | 'morphs' | undefined): FaceProfile {
  const { gaze: _old, ...rest } = profile
  return gaze ? { ...rest, gaze } : rest
}

/** `profile` with its head taking `follow` (0..1) of a look (undefined: the default share). */
export function withHeadFollow(profile: FaceProfile, follow: number | undefined): FaceProfile {
  const { headFollow: _old, ...rest } = profile
  return follow === undefined || !Number.isFinite(follow) ? rest : { ...rest, headFollow: Math.max(0, Math.min(1, follow)) }
}

/** `profile` with its head or an eye taken from the bone named `name` (undefined: found by the bones' names). */
export function withFaceBone(profile: FaceProfile, which: 'head' | 'eyeLeft' | 'eyeRight', name: string | undefined): FaceProfile {
  const bones = { ...(profile.bones ?? {}) }
  if (name) bones[which] = name
  else delete bones[which]
  const { bones: _old, ...rest } = profile
  return Object.keys(bones).length ? { ...rest, bones } : rest
}

/** The slots `profile` binds, in the groups' order (expressions, visemes, blinks and looks, channels), then any other. */
export function boundSlotsInOrder(profile: FaceProfile): string[] {
  const bound = new Set(Object.keys(profile.slots))
  const ordered = FACE_SLOT_GROUPS.flatMap(g => g.slots.filter(s => bound.has(s)))
  const listed = new Set(ordered)
  return [...ordered, ...Object.keys(profile.slots).filter(s => !listed.has(s))]
}
