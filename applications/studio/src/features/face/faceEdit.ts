import { BUILTIN_FACE_CONTROLS, FACE_CONTROL_GROUPS } from 'cleo'
import type { FaceControlDef, FaceCustomControl, FaceDef } from 'cleo'

// Edits to a face asset (utils/faces.ts), each a new face (the old one stays as it was, for undo). Engine-light.

/** `face` with `control` bound as `def` (null: unbound). An empty binding is kept: bound, moving nothing yet. */
export function withControl(face: FaceDef, control: string, def: FaceControlDef | null): FaceDef {
  const { [control]: _old, ...rest } = face.controls
  return { ...face, controls: def ? { ...rest, [control]: def } : rest }
}

/** `face` with `control`'s binding changed by `patch` (a key set to undefined is removed). */
export function patchControl(face: FaceDef, control: string, patch: Partial<FaceControlDef>): FaceDef {
  const next: FaceControlDef = { ...(face.controls[control] ?? {}) }
  for (const [k, v] of Object.entries(patch) as [keyof FaceControlDef, unknown][]) {
    const empty = v === undefined || (Array.isArray(v) && !v.length) || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)
    if (empty) delete next[k]
    else (next as Record<string, unknown>)[k] = v
  }
  return withControl(face, control, next)
}

/** `face` with its look, life or speech changed field by field (a field set to undefined goes back to the default). */
export function patchFace<K extends 'look' | 'life' | 'speech'>(face: FaceDef, key: K, patch: Partial<NonNullable<FaceDef[K]>>): FaceDef {
  const next = { ...(face[key] ?? {}) } as Record<string, unknown>
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)) delete next[k]
    else next[k] = v
  }
  const { [key]: _old, ...rest } = face
  return (Object.keys(next).length ? { ...rest, [key]: next } : rest) as unknown as FaceDef
}

/** `face` with its own controls `custom` (a name the built-ins have is left out). */
export function withCustom(face: FaceDef, custom: FaceCustomControl[]): FaceDef {
  const kept = custom.filter(c => c.name && !BUILTIN_FACE_CONTROLS.has(c.name))
  const { custom: _old, ...rest } = face
  return kept.length ? { ...rest, custom: kept } : rest
}

/** Control names in the order the built-in groups list them, then any other (a face's own), alphabetically. */
export function boundControlsInOrder(names: Iterable<string>): string[] {
  const set = new Set(names)
  const ordered = FACE_CONTROL_GROUPS.flatMap(g => g.controls.filter(c => set.has(c)))
  const listed = new Set(ordered)
  return [...ordered, ...[...set].filter(c => !listed.has(c)).sort()]
}

/** A name with its side swapped (`Left`/`Right`, `_L`/`_R`, `.L`/`.R`, `L_`/`R_`), or null when it names no side. */
export function otherSide(name: string): string | null {
  const swaps: [RegExp, (m: string) => string][] = [
    [/Left|Right/, m => (m === 'Left' ? 'Right' : 'Left')],
    [/left|right/, m => (m === 'left' ? 'right' : 'left')],
    [/(?<=[_.\s-])[LR](?=$|[_.\s-])/, m => (m === 'L' ? 'R' : 'L')],
    [/^[LR](?=[_.\s-])/, m => (m === 'L' ? 'R' : 'L')],
    [/(?<=[_.\s-])[lr](?=$|[_.\s-])/, m => (m === 'l' ? 'r' : 'l')],
  ]
  for (const [re, swap] of swaps) if (re.test(name)) return name.replace(re, swap)
  return null
}

/**
 * `face` with `control`'s binding copied onto its mirror partner, each morph and control it names swapped to the
 * other side (a name with no side is kept). Its poses are left as the partner had them: a pose's other side is
 * another pose, which only the rig knows. Null when the control has no partner or no binding.
 */
export function mirrorControl(face: FaceDef, control: string, partner: string | undefined): FaceDef | null {
  const def = face.controls[control]
  if (!def || !partner) return null
  const side = (n: string) => otherSide(n) ?? n
  const { poses: _poses, ...rest } = def
  const theirs = face.controls[partner]?.poses
  const next: FaceControlDef = {
    ...rest,
    ...(def.morphs ? { morphs: def.morphs.map(([m, w]) => [side(m), w] as [string, number]) } : {}),
    ...(def.controls ? { controls: def.controls.map(([c, w]) => [side(c), w] as [string, number]) } : {}),
    ...(theirs ? { poses: theirs } : {}),
  }
  return withControl(face, partner, next)
}
