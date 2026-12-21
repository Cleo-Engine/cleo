// The Creator library: assets saved in Cleo Creator, shared with the Cleo Studio.
//
// Both apps share this IndexedDB database. On one origin (the desktop app, dev: the Creator at /creator/)
// each opens it directly; on the web, where the Creator has a site of its own, the Creator reaches
// Studio's through a hidden frame of Studio's origin (frame.ts). The Creator writes an asset whenever
// it changes; Studio mirrors each asset into the /Creator folder of every LINKED project that receives it
// (links.ts) and listens on the channel to follow edits live. See store.ts and channel.ts.

export type CreatorAssetKind = 'foliage' | 'fx' | 'world' | 'motion' | 'character' | 'pose' | 'video' | 'material';

export const CREATOR_KINDS: readonly CreatorAssetKind[] = ['foliage', 'fx', 'world', 'motion', 'character', 'pose', 'video', 'material'];

/** One file an asset carries: a .glb, a PNG, a sidecar JSON... */
export interface CreatorFile {
  name: string;
  mime: string;
  blob: Blob;
}

/**
 * What an asset is, without its files. Listing reads only these, never the blobs.
 *
 * `revision` grows by one with every write that changed something, so a reader that has applied revision
 * N knows exactly whether it is behind. A delete leaves a tombstone (`deleted`, no files) at a new revision,
 * so a project that still uses the asset learns that it is gone rather than never hearing of it again.
 */
export interface CreatorAssetMeta {
  id: string;
  kind: CreatorAssetKind;
  name: string;
  /** The Creator's document: what reopening the asset in the Creator loads. Opaque to Studio. */
  doc: unknown;
  revision: number;
  /** A hash of every file's bytes and the document; a write with the same hash is skipped. */
  contentHash: string;
  updatedAt: number;
  /** The generator's sidecar (core/generator.ts `sidecar`), parsed: what Studio builds the asset from. */
  sidecar: Record<string, unknown> | null;
  /** Files Studio imports. */
  fileNames: string[];
  /** Files only the Creator reads back (a user's texture overrides): kept with the asset, never imported. */
  privateFileNames: string[];
  /** The Creator explorer's folder under the tool's root ('' or absent: the root), '/'-separated. */
  folder?: string;
  /** A small PNG data URL of the asset, for the explorer's cards. Not part of the content hash. */
  thumbnail?: string;
  /**
   * A project open in a Creator tab and not saved as an asset yet: kept here like any asset (so the tab reopens it,
   * private files and all), but no Studio project receives it and the Assets explorer does not list it, until
   * File ▸ Save as Asset (`saveCreatorDraft`).
   */
  draft?: true;
  /**
   * The document as edited since its last bake, in a mode that bakes by hand (FX, Foliage, World): reopening the asset
   * shows it, and its `doc` and files stay the last bake's until the next. Absent: nothing unbaked. Opaque to Studio,
   * which builds from `doc` and the files; written without a new revision (`saveCreatorWorkingDoc`), cleared by a bake.
   */
  working?: unknown;
  deleted?: true;
}

/**
 * Messages on the `cleo-creator` BroadcastChannel, posted after the write commits. `links`: the link settings
 * changed (links.ts); `directory`: Studio published its project list again.
 */
export type CreatorMessage =
  | { type: 'upsert'; id: string; revision: number }
  | { type: 'delete'; id: string; revision: number }
  | { type: 'links' }
  | { type: 'directory' };

/** An asset message (upsert or delete), rather than a settings one. */
export function isAssetMessage(msg: CreatorMessage): msg is Extract<CreatorMessage, { id: string }> {
  return msg?.type === 'upsert' || msg?.type === 'delete';
}
