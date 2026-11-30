import type { TextureAsset } from '../../utils/textureAssets'
import { onProjectClose } from '../../utils/projectLifecycle'
import type { AssetProvenance } from './types'

// A texture's record is minted later than the texture itself: the TextureManager holds it first, and the asset
// reconciler (assets/VfsContext.tsx) makes its Image and Texture records a render or more behind. A download that
// registers a texture says here where it came from, and the reconciler stamps that on the record it mints.

const hints = new Map<string, AssetProvenance>()

/** The texture `id`, when its record is minted, was downloaded as `provenance`. */
export function hintTexture(id: string, provenance: AssetProvenance): void {
  hints.set(id, provenance)
}

/**
 * `texture` with the provenance hinted for it, if any. The hint is kept (until the project closes): a record minted
 * twice, or minted again after its texture was re-registered, gets it again.
 */
export function withTextureHint(texture: TextureAsset): TextureAsset {
  const provenance = hints.get(texture.id)
  return !provenance || texture.provenance ? texture : { ...texture, provenance }
}

onProjectClose(() => hints.clear())
