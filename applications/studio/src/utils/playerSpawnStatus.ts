// What each Player Spawn's viewport marker last found, for its inspector card: the marker computes it (it is the
// one that knows the template and the scene's solids every frame), the card reads it on a short poll.

export type PlayerSpawnState =
  /** No template chosen. */
  | 'none'
  /** The template is gone from the library. */
  | 'missing'
  /** The template has no Controller a player drives. */
  | 'notPlayer'
  /** The template has no colliders to test. */
  | 'noColliders'
  /** A 2D scene: clearance is not checked. */
  | 'flat'
  | 'clear'
  | 'blocked'

export interface PlayerSpawnStatus {
  state: PlayerSpawnState
  templateName: string | null
  /** What it would overlap, when blocked. */
  blockedBy: string | null
  /** Why the template is not a player's, when notPlayer. */
  problem: string | null
}

const statuses = new Map<string, PlayerSpawnStatus>()

export const playerSpawnStatus = {
  get: (id: string): PlayerSpawnStatus | undefined => statuses.get(id),
  set: (id: string, status: PlayerSpawnStatus): void => { statuses.set(id, status) },
  delete: (id: string): void => { statuses.delete(id) },
}

/** The card's line for a status. */
export function playerSpawnHint(s: PlayerSpawnStatus | undefined): string {
  if (!s) return 'Shown in the viewport once the scene is drawn.'
  const name = s.templateName ? `“${s.templateName}”` : 'The template'
  switch (s.state) {
    case 'none': return 'Choose the template the player is made from.'
    case 'missing': return 'Its template is gone: choose another.'
    case 'notPlayer': return `${name} has no Controller a player drives${s.problem ? ` (${s.problem})` : ''}.`
    case 'noColliders': return `${name} has no colliders, so nothing can block it.`
    case 'flat': return 'Clearance is checked in 3D scenes.'
    case 'clear': return `Clear: ${name} fits here.`
    case 'blocked': return `Blocked by “${s.blockedBy}”: ${name} would start inside it.`
  }
}
