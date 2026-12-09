// The asset-source contract: an online asset library Studio browses, downloads from and imports, the way
// Unreal's Bridge (Megascans) and Fab do. A source is brought by an addon (AddonContributions.assetSources): the
// addon only answers these calls, and everything else is Studio's (features/assetSources): the browser in
// the addon's dock tab, the drag onto the viewport or the Assets explorer, the download with its progress card,
// the import (the model import wizard for models), placing the result, and the provenance each imported asset
// keeps. The sources are addons in src/addons, which see this contract through src/addons/api: Poly Haven is the
// first; Sketchfab the second, whose downloads need the user's own account and whose assets each carry their own
// license; ambientCG the third, whose servers only the desktop app can reach (AddonNetwork).

/** What a source offers: models (imported through the model import wizard), PBR materials and HDRI skies. */
export type SourceAssetKind = 'model' | 'material' | 'hdri';

export const SOURCE_ASSET_KINDS: readonly SourceAssetKind[] = ['model', 'material', 'hdri'];

/** The license an asset is published under. */
export interface AssetLicense {
  /** Its SPDX id where it has one ('CC0-1.0'), else a `LicenseRef-` id of the source's. */
  readonly id: string;
  /** Its name as shown ('CC0 1.0 Universal'). */
  readonly name: string;
  /** Where its text is. */
  readonly url: string;
  /** Whether using the asset requires crediting its authors. */
  readonly attributionRequired: boolean;
  /** Whether it may be used in a commercial product. */
  readonly commercialUse: boolean;
  /** Whether a changed version of it may NOT be shared (Creative Commons' NoDerivatives). */
  readonly noDerivatives?: boolean;
  /** Whether a changed version of it must be shared under the same license (Creative Commons' ShareAlike). */
  readonly shareAlike?: boolean;
  /** Whether it may only be used about newsworthy events (an editorial license). */
  readonly editorialOnly?: boolean;
  /** Its full name, for a credit line ('Creative Commons Attribution'), when it differs from `name`. */
  readonly fullName?: string;
  /** The source's own summary of what it asks ('Author must be credited. Commercial use is allowed.'). */
  readonly requirements?: string;
}

/** What a browser card knows of an asset's license before its details are read. */
export type ItemLicense = Pick<AssetLicense, 'id' | 'name' | 'attributionRequired' | 'commercialUse' | 'noDerivatives' | 'shareAlike' | 'editorialOnly'>;

export interface AssetAuthor {
  readonly name: string;
  /** What they did ('Photography', 'Processing'), when the source says. */
  readonly role?: string;
  /** Their page on the source's site. */
  readonly url?: string;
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
  /** The line the source asks credits to carry ('Models provided by Sketchfab'), as it was at the download. */
  readonly sourceCredit?: string;
  /** What Studio changed in the download before importing it ('Textures reduced to 2K'), for a credit line. */
  readonly changes?: string;
}

/** A category to narrow a search to. */
export interface SourceCategory {
  readonly id: string;
  readonly label: string;
  /** How many assets it holds, when the source knows. */
  readonly count?: number;
}

/**
 * The orders a browser can ask for. `popular` is the source's own measure (downloads, likes); `downloads` is all-time
 * downloads, for a source whose own measure is something else.
 */
export type SourceSort = 'popular' | 'newest' | 'name' | 'relevance' | 'viewed' | 'downloads';

/** One choice of a sort or a filter, as the browser lists it. */
export interface SourceOption<T extends string = string> {
  readonly id: T;
  readonly label: string;
  /** Its tooltip, when the label needs one. */
  readonly title?: string;
}

/**
 * A narrowing a source offers beyond text and category (a license, a size): one select in the browser's toolbar.
 * The browser adds the "any" choice itself; a query carries the id of the option picked, or nothing.
 */
export interface SourceFilter {
  readonly id: string;
  /** What its "any" choice says ('Any license'). */
  readonly anyLabel: string;
  /** Its tooltip. */
  readonly title: string;
  readonly options: readonly SourceOption[];
}

export interface SourceQuery {
  readonly kind: SourceAssetKind;
  /** Words every result must match (name, tags, categories). Empty or absent lists everything. */
  readonly text?: string;
  /** A SourceCategory id. */
  readonly category?: string;
  readonly sort?: SourceSort;
  /** The option picked of each SourceFilter, by filter id; a filter left at "any" is absent. */
  readonly filters?: Readonly<Record<string, string>>;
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
  /** Its license, when the source's list says (a source whose assets all share one leaves it out). */
  readonly license?: ItemLicense;
  /** Who made it, as the card's tooltip names them. */
  readonly author?: string;
}

export interface SourcePage {
  readonly items: readonly SourceItem[];
  /** How many match the whole query, past this page, when the source knows. */
  readonly total?: number;
  /** Whether more follow this page, for a source that does not know the total. */
  readonly more?: boolean;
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

/**
 * The material maps a texture download can bring. `orm` is one image packing occlusion, roughness, metalness in R, G, B;
 * `normal` is OpenGL-style (green up); `emissive` glows at its colour; `opacity` is a grayscale cutout (white kept).
 */
export type MaterialMapSlot =
  | 'baseColor' | 'normal' | 'orm' | 'roughness' | 'metallic' | 'occlusion' | 'displacement' | 'emissive' | 'opacity';

/**
 * A finished download, normalised for Studio's importers:
 * - a model is the files of one model (a .gltf, its .bin and its textures), each with its folder-relative path in
 *   `relativePath` (as a dropped folder gives it), so the model importer keeps them together;
 * - a material is one image per map, and the real-world size one repeat of it covers (metres), when known;
 * - an HDRI is one equirectangular panorama, a Radiance .hdr or an OpenEXR .exr, and the exposure to bake its sky at.
 */
export type SourceDownload = (
  | {
    readonly kind: 'model';
    readonly files: readonly File[];
    /** Whether the import wizard starts with Normalize size on: the source's models come at any scale. */
    readonly normalizeSize?: boolean;
    /** What the source changed in the files before handing them over ('Textures reduced to 2K'). */
    readonly changes?: string;
  }
  | { readonly kind: 'material'; readonly maps: Partial<Record<MaterialMapSlot, File>>; readonly sizeMetres?: readonly [number, number] }
  | { readonly kind: 'hdri'; readonly file: File; readonly exposureEv?: number }
) & {
  readonly name: string;
  /** The variant actually downloaded, when the one asked for was not there (the nearest resolution). */
  readonly variant?: string;
};

/** Bytes received so far and in all (0 when not known yet). */
export type DownloadProgress = (loaded: number, total: number) => void;

/** Who a source account belongs to. */
export interface SourceUser {
  /** Their user name on the source. */
  readonly name: string;
  /** The name they show, when it differs. */
  readonly displayName?: string;
  readonly profileUrl?: string;
}

/**
 * A source whose downloads need the user's own account. The user pastes a token the source's site gives them;
 * Studio keeps it on this computer only (sourceAccounts.ts), never in the project, and hands it to `download`.
 */
export interface SourceAccount {
  /** What the source calls the token ('API token'). */
  readonly tokenLabel: string;
  /** The page of the source's site where the user finds it. */
  readonly tokenPageUrl: string;
  /** Who `token` belongs to. Rejects with a SignInRequiredError('rejected') when the source refuses it. */
  verify(token: string, signal?: AbortSignal): Promise<SourceUser>;
}

/** What a download of a source with an account is handed. */
export interface SourceCredentials {
  readonly token: string;
}

/** A download that needs the user signed in to the source: `missing` with no token, `rejected` when it was refused. */
export class SignInRequiredError extends Error {
  constructor(readonly sourceId: string, readonly reason: 'missing' | 'rejected', message?: string) {
    super(message ?? (reason === 'missing' ? 'Sign in to download.' : 'The source refused the sign-in. Sign in again.'));
    this.name = 'SignInRequiredError';
  }
}

export const isSignInRequired = (e: unknown): e is SignInRequiredError =>
  e instanceof SignInRequiredError || (e as Error)?.name === 'SignInRequiredError';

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
  /** Cards the browser asks for at once (a source that pages its own catalogue picks a multiple of its page). */
  readonly pageSize?: number;
  /** The orders it offers for `kind`, the first being the one with no search text. Absent: the browser's own list. */
  sorts?(kind: SourceAssetKind): readonly SourceOption<SourceSort>[];
  /** The narrowings it offers for `kind`, beyond text and category. */
  filters?(kind: SourceAssetKind): readonly SourceFilter[];
  /** Present when downloading needs the user's own account (browsing does not). */
  readonly account?: SourceAccount;
  categories(kind: SourceAssetKind, signal?: AbortSignal): Promise<readonly SourceCategory[]>;
  search(query: SourceQuery, signal?: AbortSignal): Promise<SourcePage>;
  details(kind: SourceAssetKind, itemId: string, signal?: AbortSignal): Promise<SourceItemDetails>;
  /** The variant a download of `kind` starts on (the project's last choice), when the source keeps one. */
  preferredVariant?(kind: SourceAssetKind): string | undefined;
  /** Keep `variant` as the one a download of `kind` starts on. */
  rememberVariant?(kind: SourceAssetKind, variant: string): void;
  /**
   * Download one asset. Rejects with an AbortError when `signal` aborts, and, for a source with an `account`, with a
   * SignInRequiredError when `credentials` are missing or refused.
   */
  download(request: SourceRequest, onProgress: DownloadProgress, signal: AbortSignal, credentials?: SourceCredentials): Promise<SourceDownload>;
}
