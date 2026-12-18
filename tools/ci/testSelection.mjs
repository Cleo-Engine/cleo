// Only shorten a run for known paths. Shared code, infrastructure and unknown
// paths need the full gate. Release area selection stays independent.
export function selection(paths) {
  const known = /^(?:src\/(?:graphics|audio|input|ui|water|physics|elements|animation|particles|data|terrain)\/|applications\/(?:studio|creator|app-kit)\/|docs\/|tests\/[^/]+\.test\.ts$)/
  const full = !paths.length || paths.some(p => !known.test(p) || /(?:package(?:-lock)?\.json|config\.|\.test\.ts$)/.test(p))
  const touches = pattern => full || paths.some(p => pattern.test(p))
  return {
    water: touches(/water|terrain|physics|wave|fluid/i),
    physics: touches(/physics|water|terrain|animation|input|collid|character|vehicle|joint|ragdoll|foliage/i),
    creator: touches(/^applications\/(?:creator|app-kit)\/|terrain|foliage|world|water|particles|geometry|texture|material/i),
  }
}

// Backend smoke checks stay on every engine PR. The default backend also
// keeps crouch, water shapes, lit particles and every integration contract.
export const smokeBackends = ['characterGround', 'physicsTriggerOverlap']
export const longPhysics = ['vehicleJointed', 'vehiclePresets', 'poweredRagdoll', 'characterSlopeHold']
export const longWater = ['waterBake', 'waterLocalFlow']
