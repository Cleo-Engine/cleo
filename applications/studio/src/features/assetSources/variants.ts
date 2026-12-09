// How a download's variant id reads in Studio's chrome. Sources name their variants as they like: Poly Haven by
// resolution ('2k'), Sketchfab by the size its textures are capped at ('2k') or 'original'. A resolution reads in
// capitals ('2K'), a word as a word ('Original'), anything else as the source gave it.

export function variantLabel(id: string): string {
  if (/^\d+k$/i.test(id)) return id.toUpperCase()
  if (/^[a-z]+$/.test(id)) return id.charAt(0).toUpperCase() + id.slice(1)
  return id
}
