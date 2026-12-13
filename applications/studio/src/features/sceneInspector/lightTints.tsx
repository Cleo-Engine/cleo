import React, { createContext, useContext, useEffect, useState } from 'react'
import type { Scene } from 'cleo'
import { readableLightColor, rgb01ToHex } from '@cleo/app-kit/ui'

// A light's icon in the scene tree and the Graph view shows the light's own colour (nodeCategories.ts): the hex each
// light's glyph takes, kept current. Read on every SCENE_CHANGED and on a short interval besides, because a colour
// can change with no event the tree hears (a script, a Sequencer key, the agent); the map is replaced only when a
// colour actually changed, so a quiet scene re-renders nothing.

const POLL_MS = 250
const NONE: ReadonlyMap<string, string> = new Map()

/** The icon colour of every light in `scene`, by node id. */
export function readLightTints(scene: Scene | null | undefined): Map<string, string> {
  const out = new Map<string, string>()
  if (!scene) return out
  for (const node of scene.lights) {
    if (!node.isEditorOwned) out.set(node.id, rgb01ToHex(readableLightColor(node.light.diffuse)))
  }
  return out
}

const signature = (tints: ReadonlyMap<string, string>): string => {
  let s = ''
  for (const [id, hex] of tints) s += `${id}=${hex};`
  return s
}

/** `readLightTints`, kept current while mounted. */
export function useLightTints(scene: Scene | null | undefined, events: { on(e: string, f: (...a: any[]) => void): unknown; off(e: string, f: (...a: any[]) => void): unknown }): ReadonlyMap<string, string> {
  const [tints, setTints] = useState<ReadonlyMap<string, string>>(() => readLightTints(scene))
  useEffect(() => {
    let last = ''
    const refresh = () => {
      const next = readLightTints(scene)
      const sig = signature(next)
      if (sig === last) return
      last = sig
      setTints(next)
    }
    refresh()
    const timer = window.setInterval(refresh, POLL_MS)
    events.on('SCENE_CHANGED', refresh)
    return () => { window.clearInterval(timer); events.off('SCENE_CHANGED', refresh) }
  }, [scene, events])
  return tints
}

const LightTintsContext = createContext<ReadonlyMap<string, string>>(NONE)

/** Gives the rows below it their lights' colours (NodeTypeGlyph `nodeId`). */
export function LightTintsProvider({ tints, children }: { tints: ReadonlyMap<string, string>; children: React.ReactNode }) {
  return <LightTintsContext.Provider value={tints}>{children}</LightTintsContext.Provider>
}

/** The icon colour of the light `nodeId`, or undefined when it is not a light (or no provider is above). */
export const useLightTint = (nodeId: string | undefined): string | undefined => {
  const tints = useContext(LightTintsContext)
  return nodeId ? tints.get(nodeId) : undefined
}
