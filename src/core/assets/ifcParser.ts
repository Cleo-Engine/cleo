// Where an IFC file read while the application runs is parsed (an Element Model a Data Binding shows,
// src/remote/boundElementContent.ts): off the page's thread, by the host, which carries the IFC reader (web-ifc) and
// loads it only when one is first read. The player parses in its remote content worker, Studio in its import worker.
// A leaf, so the runtime can name the seam without carrying the reader.

import type { ElementBatch } from '../../elements/batchElements';
import type { ElementTable } from '../../elements/elementData';
import type { ImportReport } from '../../elements/importReport';
import type { ElementGeoref } from '../../elements/georef';

/** What an IFC file is read into: an Element Model's batches (made by place) and element table. */
export interface IfcParseResult {
    schema: string;
    batches: ElementBatch[];
    elements: ElementTable;
    origin: [number, number, number];
    /** What the file held that was not kept (absent from an older parser). */
    report?: ImportReport;
    /** Where the file says it stands on a map. */
    georef?: ElementGeoref | null;
}

/** Parses an IFC file's bytes, off the main thread. `onProgress` gets 0..1 and what it is doing. */
export type IfcFileParser = (bytes: Uint8Array, onProgress?: (fraction: number, stage: string) => void) => Promise<IfcParseResult>;

let parser: IfcFileParser | null = null;

/** Where IFC files are parsed from now on (null: they cannot be read here). */
export function setIfcFileParser(next: IfcFileParser | null): void {
    parser = next;
}

/** The parser set, or null. */
export function ifcFileParser(): IfcFileParser | null {
    return parser;
}
