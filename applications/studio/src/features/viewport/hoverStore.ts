// The node the scene or template viewport's hover card is open on (NodeHoverCard.tsx), by id: EngineContext outlines
// it thin, as a model tab outlines the part under its pointer (Renderer.setHoveredPart). Null while no card is open.

let hovered: string | null = null
const listeners = new Set<() => void>()

export function getViewportHover(): string | null {
  return hovered
}

export function setViewportHover(id: string | null): void {
  if (id === hovered) return
  hovered = id
  for (const listener of listeners) listener()
}

export function subscribeViewportHover(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
