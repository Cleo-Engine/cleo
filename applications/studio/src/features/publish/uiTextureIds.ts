// The textures a UI image node shows: a published application keeps their images decoded (the player shows them as
// <img>), and publishing ships them as images a browser decodes rather than KTX2 (ktx2Textures.ts). One walk for both.

/** The texture ids UI image nodes in the tree at `node` show. */
export function collectUiTextureIds(node: any, out: Set<string> = new Set()): Set<string> {
  if (!node || typeof node !== 'object') return out;
  // Any node whose `ui` payload names a texture, as the publish walk reads it (utils/references.ts): a uiImage.
  const id = node.ui?.textureId;
  if (typeof id === 'string' && id) out.add(id);
  for (const child of (node.children ?? [])) collectUiTextureIds(child, out);
  return out;
}

/**
 * Every texture a page shows as an image anywhere in an application's data: a UI image's in its scenes and templates, and the
 * splash's (its spec names its pictures by texture id: every string in it is taken, which can only keep too many).
 */
export function uiTextureIdsOf(data: any): Set<string> {
  const out = new Set<string>();
  for (const entry of Object.values<any>(data?.scenes ?? {})) collectUiTextureIds(entry?.scene, out);
  for (const t of (data?.templates ?? [])) collectUiTextureIds(t?.node, out);
  const strings = (value: unknown): void => {
    if (typeof value === 'string') { if (value) out.add(value); }
    else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v);
  };
  strings(data?.splash);
  return out;
}
