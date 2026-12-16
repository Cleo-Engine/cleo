import { CLEO_BRAND_FONT, CLEO_LOGO_FILES, type GamePageInfo } from 'cleo'
import type { TextureAsset } from '../../utils/textureAssets'
import { splashOf, splashScreenSpec, splashTextureIds, type ProjectSettings } from '../options/projectSettings'
import { textureSourceBlob } from './gameIcons'

// What a published application's page shows before anything has loaded: Cleo's splash with the application's name and
// version, or the look the project gives it (Options ▸ Project ▸ Published application ▸ Splash and loading). The page
// carries it as markup and `window.CLEO_GAME_INFO` (the engine's cleoPage.ts writes both), and what it shows as files
// beside index.html, which a publish writes: Cleo's logo as cleo/logo.png and cleo/logo-pixel.png, the wordmarks'
// typeface as cleo/outfit.ttf (with its licence), and each picture the settings name as splash/<texture id>.<ext>.

/** The page's splash and the files it needs (its images and Cleo's typeface), by their path beside index.html. */
export interface SplashFiles {
  page: GamePageInfo
  images: Record<string, ArrayBuffer>
}

/** The file extension of each image type a browser shows; anything else stays in game.bin alone. */
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
}

/** Cleo's logo files and the brand typeface with its licence, read from Studio's own (brand/), at the paths the page names them by. */
export async function cleoLogoFiles(base: string = import.meta.env.BASE_URL): Promise<Record<string, ArrayBuffer>> {
  const files: Record<string, ArrayBuffer> = {}
  const sources = {
    [CLEO_LOGO_FILES.logo]: 'brand/logo.png', [CLEO_LOGO_FILES.logoPixels]: 'brand/logo-pixel.png',
    [CLEO_BRAND_FONT.font]: 'brand/outfit.ttf', [CLEO_BRAND_FONT.license]: 'brand/outfit-OFL.txt',
  }
  await Promise.all(Object.entries(sources).map(async ([path, source]) => {
    const res = await fetch(`${base}${source}`).catch(() => null)
    if (!res?.ok) throw new Error(`Cleo's ${source} cannot be read from Studio, so the application's splash would go without it.`)
    files[path] = await res.arrayBuffer()
  }))
  return files
}

/**
 * The splash a publish writes into the application's page: its name and version, the project's style and intro cards
 * with each picture named by its file, Cleo's logo files and the pictures'. A picture whose bytes are gone, or that is
 * not an image a browser shows, is left out and said in `warnings`.
 */
export async function splashFiles(
  settings: ProjectSettings, game: { name: string; version: string }, textures: readonly TextureAsset[],
): Promise<{ files: SplashFiles; warnings: string[] }> {
  const warnings: string[] = []
  const images = await cleoLogoFiles()
  const sp = splashOf(settings)
  const fileOf = new Map<string, string>()
  for (const id of splashTextureIds(sp)) {
    const blob = await textureSourceBlob(id, textures)
    const name = textures.find(t => t.id === id)?.name ?? id
    const ext = blob ? IMAGE_EXTENSIONS[blob.type] : undefined
    if (!blob) { warnings.push(`The splash image "${name}" has no data in this project: the application's splash goes without it.`); continue }
    if (!ext) { warnings.push(`The splash image "${name}" is a ${blob.type || 'file'} a browser cannot show: use a PNG, JPEG, WebP or GIF.`); continue }
    const path = `splash/${id}.${ext}`
    images[path] = await blob.arrayBuffer()
    fileOf.set(id, path)
  }
  // A picture with no file reads as none; the spec's own default for the logo is Cleo's, so a missing logo image is none.
  const spec = splashScreenSpec(sp, id => fileOf.get(id) ?? '')
  if (sp.logo === 'image' && sp.logoImage && !fileOf.has(sp.logoImage)) spec.style.logo = null
  if (spec.style.backgroundImage === '') delete spec.style.backgroundImage
  const cards = spec.cards.map(c => (c.image === '' ? { ...(c.text ? { text: c.text } : {}), seconds: c.seconds } : c))
    .filter(c => c.image || c.text)
  return {
    files: { page: { name: game.name, version: game.version, style: spec.style as GamePageInfo['style'], cards, madeWithCleo: spec.madeWithCleo }, images },
    warnings,
  }
}
