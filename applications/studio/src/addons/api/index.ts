// The addon API: everything an addon in src/addons may use of Studio, and the only module of Studio it may import
// (an addon's `manifest.ts` imports the light half, ./manifest, instead). tests/addonBoundaries.test.ts holds every
// addon folder to that. Writing one: docs/studio/writing-addons.md.
//
// An addon is a folder: `manifest.ts` (its default export, `defineAddon({...})`: name, panels, logo, `load`), its
// logo, and the module `load` imports (`addon.tsx`, an AddonModule). An asset-source addon's module makes an
// AssetSource and hands it to Studio with its dock panel (assetSourcePanel); Studio does the rest: the browser,
// drops on the viewport and the explorer, downloads with progress, the model import wizard, materials and skies,
// provenance, credits on Publish, re-downloading missing files.

// --- the manifest --------------------------------------------------------------------------------------------------
export { ADDON_ID, defineAddon, imageLogo } from './manifest'
export type { AddonCategory, AddonManifest, AddonNetwork, AddonPanelSpec } from './manifest'

// --- the module ----------------------------------------------------------------------------------------------------
export type {
  AddonContext, AddonContributions, AddonFetchInit, AddonModule, AddonPanelProps, AddonSlotName, AddonStopReason,
} from '../../features/addons/types'
export { SourceUnavailableError } from '../../features/addons/addonFetch'
export { assetSourcePanel } from './panel'

// --- the asset-source contract -------------------------------------------------------------------------------------
export type {
  AssetAuthor, AssetLicense, AssetProvenance, AssetSource, DownloadProgress, ItemLicense, MaterialMapSlot,
  SourceAccount, SourceAssetKind, ArtAssetKind, SourceCategory, SourceCredentials, SourceDownload, SourceFact, SourceFilter,
  SourceItem, SourceItemDetails, SourceOption, SourcePage, SourcePrefabDetails, SourcePrefabEntry, SourceQuery,
  SourceRequest, SourceSort, SourceUser, SourceVariant,
} from '../../features/assetSources/types'
export { SOURCE_ASSET_KINDS, SignInRequiredError, isSignInRequired } from '../../features/assetSources/types'

// --- downloading ---------------------------------------------------------------------------------------------------
export { DownloadError, abortable, downloadedFile, fetchWithProgress, inParallel } from '../../features/assetSources/download'
export type { FetchWithProgressOptions } from '../../features/assetSources/download'
export { ArchiveError, safeArchivePath, sharedTopFolder, unzipArchive } from '../../features/assetSources/archive'
export type { UnzipOptions } from '../../features/assetSources/archive'
export { browserCodec, cappedSize, capModelTextures, imageSize } from '../../features/assetSources/textureCap'
export type { ImageCodec } from '../../features/assetSources/textureCap'

// --- prefabs -------------------------------------------------------------------------------------------------------
// A prefab source (kind 'prefab') hands Studio a `.cleoprefab` file; Studio reads, installs and places it
// (features/prefabs). What a source needs to serve one: where Cleo's own catalogues are, the pack's checksum, and the
// cache of packs this computer already has.
export { PREFAB_CATEGORIES } from '../../features/prefabs/manifest'
export type { PrefabCategory } from '../../features/prefabs/manifest'
export { fetchCatalogFile, firstPartyCatalogBase, localCatalogues, resolveCatalogBase } from '../../features/prefabs/catalogBase'
export { sha256Hex } from '../../features/prefabs/packFile'
export { cachePack, cachedPack } from '../../features/prefabs/packCache'
