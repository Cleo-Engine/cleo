import { batchesOfElementData, writeElementFile, type ElementModelNode } from 'cleo'

// An Element Model saved as a streamable element file (`.cleoelements`, docs/reference/file-formats.md): what a server
// hosts for an Element Model bound to it by a Data Binding (docs/studio/elements.md › Models from live data).

/** The element file of what `node` shows, or null when it holds no model. */
export function elementFileOf(node: ElementModelNode): Uint8Array | null {
  const data = node.elementData
  if (!data || !data.models.length) return null
  return writeElementFile(batchesOfElementData(data as Parameters<typeof batchesOfElementData>[0]), data.elements, data.origin, data.source)
}

/** A file name from `name`: nothing a file system refuses. */
export function elementFileName(name: string): string {
  return `${name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'model'}.cleoelements`
}

/** Save `node`'s model as an element file: a browser downloads it, the desktop app asks where. */
export function saveElementFile(node: ElementModelNode): boolean {
  const bytes = elementFileOf(node)
  if (!bytes) return false
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url
  a.download = elementFileName(node.name)
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return true
}
