// The asset-source contract: an online asset library the editor browses, downloads from and imports, the way
// Unreal's Bridge (Megascans) and Fab do. A source is brought by an addon (AddonContributions.assetSources): the
// addon only answers these calls, and everything else is the editor's (features/assetSources): the browser in
// the addon's dock tab, the drag onto the viewport or the Assets explorer, the download with its progress card,
// the import (the model import wizard for models), placing the result, and the provenance each imported asset
// keeps. Poly Haven (features/polyHaven) is the first source.

/** What a source offers: models (imported through the model import wizard), PBR materials and HDRI skies. */
export type SourceAssetKind = 'model' | 'material' | 'hdri';

export const SOURCE_ASSET_KINDS: readonly SourceAssetKind[] = ['model', 'material', 'hdri'];

/** The license an asset is published under. */
export interface AssetLicense {
  /** Its SPDX id where it has one ('CC0-1.0'). */
  readonly id: string;
  /** Its name as shown ('CC0 1.0 Universal'). */
  readonly name: string;
  /** Where its text is. */
  readonly url: string;
  /** Whether using the asset requires crediting its authors. */
  readonly attributionRequired: boolean;
  /** Whether it may be used in a commercial product. */
  readonly commercialUse: boolean;
}

export interface AssetAuthor {
  readonly name: string;
  /** What they did ('Photography', 'Processing'), when the source says. */
  readonly role?: string;
}

/**
 * Where an imported asset came from: kept on the Model, Material and Texture assets made from a download
 * (`provenance`), shown in their inspectors, and what a second drop of the same asset is matched against, so it
 * is placed again without another download.
 */
export interface AssetProvenance {
  /** The source's id (AssetSource.id) and name when it was downloaded. */
  readonly sourceId: string;
  readonly sourceName: string;
  readonly kind: SourceAssetKind;
  /** The asset's id in the source (Poly Haven's slug). */
  readonly assetId: string;
  /** Its name in the source. */
  readonly name: string;
  /** Which download of it: a resolution ('2k'). */
  readonly variant: string;
  /** Its page on the source's site. */
  readonly pageUrl: string;
  readonly license: AssetLicense;
  readonly authors: readonly AssetAuthor[];
  /** When it was downloaded (epoch ms). */
  readonly downloadedAt: number;
  /** Which piece of a download made of several assets: an HDRI sky's cube face ('+X'), a material's map ('normal'). */
  readonly part?: string;
}

/** A category to narrow a search to. */
export interface SourceCategory {
  readonly id: string;
  readonly label: string;
  /** How many assets it holds, when the source knows. */
  readonly count?: number;
}

export type SourceSort = 'popular' | 'newest' | 'name' | 'relevance';

export interface SourceQuery {
  readonly kind: SourceAssetKind;
  /** Words every result must match (name, tags, categories). Empty or absent lists everything. */
  readonly text?: string;
  /** A SourceCategory id. */
  readonly category?: string;
  readonly sort?: SourceSort;
  /** Paging: the first result to return, and how many. */
  readonly offset?: number;
  readonly limit?: number;
}

/** One asset as the browser's grid shows it. */
export interface SourceItem {
  readonly sourceId: string;
  /** Its id in the source. */
  readonly id: string;
  readonly kind: SourceAssetKind;
  readonly name: string;
  /** A small square preview image (any image URL a page can show). */
  readonly thumbnailUrl: string;
  readonly categories: readonly string[];
  readonly tags: readonly string[];
  /** A popularity score (downloads), for sorting. */
  readonly popularity?: number;
  /** When it was published (epoch ms), for sorting. */
  readonly publishedAt?: number;
}

export interface SourcePage {
  readonly items: readonly SourceItem[];
  /** How many match the whole query, past this page. */
  readonly total: number;
}

/** A download of an asset to choose from: a resolution, with its size when known. */
export interface SourceVariant {
  readonly id: string;
  readonly label: string;
  /** The download's size in bytes, all files together. */
  readonly bytes?: number;
}

/** A line of the detail pane's facts table ('Size' · '2.6 × 1.8 m'). */
export interface SourceFact {
  readonly label: string;
  readonly value: string;
}

/** Everything the detail pane shows about one asset. */
export interface SourceItemDetails extends SourceItem {
  readonly description?: string;
  readonly pageUrl: string;
  readonly license: AssetLicense;
  readonly authors: readonly AssetAuthor[];
  /** A larger preview than the thumbnail, when there is one. */
  readonly previewUrl?: string;
  readonly facts: readonly SourceFact[];
  /** Largest last is not required: listed in the order the picker shows them. */
  readonly variants: readonly SourceVariant[];
  readonly defaultVariant: string;
}

export interface SourceRequest {
  readonly kind: SourceAssetKind;
  readonly itemId: string;
  readonly variant: string;
}

/** The material maps a texture download can bring. `orm` is one image packing occlusion, roughness, metalness in R, G, B. */
export type MaterialMapSlot = 'baseColor' | 'normal' | 'orm' | 'roughness' | 'metallic' | 'occlusion' | 'displacement';

/**
 * A finished download, normalised for the editor's importers:
 * - a model is the files of one model (a .gltf, its .bin and its textures), each with its folder-relative path in
 *   `relativePath` (as a dropped folder gives it), so the model importer keeps them together;
 * - a material is one image per map, and the real-world size one repeat of it covers (metres), when known;
 * - an HDRI is one Radiance .hdr equirectangular panorama, and the exposure to bake its sky at.
 */
export type SourceDownload = (
  | { readonly kind: 'model'; readonly files: readonly File[] }
  | { readonly kind: 'material'; readonly maps: Partial<Record<MaterialMapSlot, File>>; readonly sizeMetres?: readonly [number, number] }
  | { readonly kind: 'hdri'; readonly file: File; readonly exposureEv?: number }
) & {
  readonly name: string;
  /** The variant actually downloaded, when the one asked for was not there (the nearest resolution). */
  readonly variant?: string;
};

/** Bytes received so far and in all (0 when not known yet). */
export type DownloadProgress = (loaded: number, total: number) => void;

/** An online asset library. */
export interface AssetSource {
  /** Unique among sources ('poly-haven'). */
  readonly id: string;
  readonly name: string;
  /** Its site. */
  readonly homepage: string;
  /**
   * The line the browser always shows, saying where its assets come from ('Powered by Poly Haven'). Some
   * sources' terms require one.
   */
  readonly credit: string;
  /** What it offers, in the order the browser's kind switch shows them. */
  readonly kinds: readonly SourceAssetKind[];
  categories(kind: SourceAssetKind, signal?: AbortSignal): Promise<readonly SourceCategory[]>;
  search(query: SourceQuery, signal?: AbortSignal): Promise<SourcePage>;
  details(kind: SourceAssetKind, itemId: string, signal?: AbortSignal): Promise<SourceItemDetails>;
  /** The variant a download of `kind` starts on (the project's last choice), when the source keeps one. */
  preferredVariant?(kind: SourceAssetKind): string | undefined;
  /** Keep `variant` as the one a download of `kind` starts on. */
  rememberVariant?(kind: SourceAssetKind, variant: string): void;
  /** Download one asset. Rejects with an AbortError when `signal` aborts. */
  download(request: SourceRequest, onProgress: DownloadProgress, signal: AbortSignal): Promise<SourceDownload>;
}
