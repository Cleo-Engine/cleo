// Where a glTF file read while the application runs is parsed (a model a Data Binding reads from an address,
// src/remote/modelFromUrl.ts): off the page's thread, by the host. The player parses in its remote content worker,
// Studio in its own. A leaf, so the runtime can name the seam without carrying the reader.

import type { GltfParseResult } from '../../graphics/utils/gltfLoader';

/** Parses glTF files into descriptors (GLTFLoader.parseDescriptorsFromFiles), off the main thread. */
export type GltfFileParser = (files: File[], animated: boolean) => Promise<GltfParseResult>;

let parser: GltfFileParser | null = null;

/** Where URL models are parsed from now on (null: they cannot be read here). */
export function setGltfFileParser(next: GltfFileParser | null): void {
    parser = next;
}

/** The parser set, or null. */
export function gltfFileParser(): GltfFileParser | null {
    return parser;
}
