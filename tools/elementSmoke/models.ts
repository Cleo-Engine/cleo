// Real models for the Element Model scale tools (tools/elementBench.ts, tools/elementSmoke.mjs), from a file:
//
//   .cleoelements   an element file (src/elements/elementFile.ts), as Studio exports one or elementConvert writes one
//   .model          a project folder's model asset (an example's, examples/bim/Assets/Models/*.model), its blobs read
//                   from the Blobs/ folder of the project it is in
//   .ifc, .ifczip   read as Studio's import reads them (web-ifc, then IFClite: applications/studio/src/utils/ifcBackends.ts)
//
// Each comes back as the Element Model data a node takes, with its size as a project folder saves it now (the asset's
// JSON and its blobs, through Studio's folder codec): what an import of it writes, whatever format it came in.
//
// Run through vite-node with Studio's vitest config (its aliases), as both tools do for a model.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { readElementModelData, serializeElementModelData, type ElementModelData } from '../../src/elements/elementData';
import { decodeElementBatch, decodeElementProperties, decodeElementTable, ELEMENT_FILE_HEAD, elementTocLength, parseElementToc } from '../../src/elements/elementFile';
import { elementModelDataFromBatches } from '../../src/elements/fromBatches';
import { blobSource, encodeAsset, readAssetJson } from '../../applications/studio/src/utils/folder/codec';
import { inflatePayloads } from '../../applications/studio/src/utils/payloads';
import type { IfcReader } from '../../applications/studio/src/utils/ifcRead';
import { readerSlot } from '../../applications/studio/src/utils/ifcReaders';
import { ifcLiteBackend, readIfcWithFallback, webIfcBackend } from '../../applications/studio/src/utils/ifcBackends';

export interface LoadedElementModel {
    /** The file's name, without its folder and extension. */
    name: string;
    file: string;
    data: ElementModelData;
    /** The file's own size (a model asset's with the blobs it names). */
    fileBytes: number;
    /** What a project folder saves for it now: the model asset's JSON and its blobs. */
    savedBytes: number;
    /** Of that, the JSON (the rest is blobs). */
    savedJsonBytes: number;
    /** Seconds reading the file took (an IFC file's import). */
    readS: number;
}

/** Load `file` (see the header). */
export async function loadElementModel(file: string): Promise<LoadedElementModel> {
    const started = performance.now();
    const ext = path.extname(file).toLowerCase();
    const bytes = new Uint8Array(readFileSync(file));
    let data: ElementModelData | null;
    let fileBytes = bytes.byteLength;
    if (ext === '.cleoelements') data = fromElementFile(bytes);
    else if (ext === '.model') ({ data, blobBytes: fileBytes } = await fromModelAsset(file, bytes)), fileBytes += bytes.byteLength;
    else if (ext === '.ifc' || ext === '.ifczip') data = await fromIfc(file, bytes);
    else throw new Error(`${file}: an Element Model comes from a .cleoelements, .model, .ifc or .ifczip file`);
    if (!data) throw new Error(`${file} holds no Element Model`);
    const readS = (performance.now() - started) / 1000;
    const saved = await savedSize(data);
    return { name: path.basename(file, path.extname(file)), file, data, fileBytes, ...saved, readS };
}

function fromElementFile(bytes: Uint8Array): ElementModelData {
    const toc = parseElementToc(bytes.subarray(ELEMENT_FILE_HEAD, ELEMENT_FILE_HEAD + elementTocLength(bytes.subarray(0, ELEMENT_FILE_HEAD))));
    const section = (s: { offset: number; length: number }) => bytes.subarray(s.offset, s.offset + s.length);
    const table = decodeElementTable(section(toc.table));
    table.properties = decodeElementProperties(section(toc.properties));
    const batches = toc.batches.map(b => decodeElementBatch(section(b), b));
    return elementModelDataFromBatches(batches, table, toc.origin, toc.source);
}

async function fromModelAsset(file: string, bytes: Uint8Array): Promise<{ data: ElementModelData | null; blobBytes: number }> {
    const read = readAssetJson(new TextDecoder().decode(bytes));
    if (!read.ok) throw new Error(`${file}: ${read.message}`);
    // The project the asset is in: the nearest folder above it with a Blobs/ folder.
    let project = path.dirname(file);
    while (!existsSync(path.join(project, 'Blobs')) && path.dirname(project) !== project) project = path.dirname(project);
    const blob = (hash: string) => {
        const at = path.join(project, 'Blobs', hash.slice(0, 2), `${hash}.bin`);
        return existsSync(at) ? new Uint8Array(readFileSync(at)) : undefined;
    };
    const missing = read.refs.filter(h => !blob(h));
    if (missing.length) throw new Error(`${file}: ${missing.length} blob(s) are not in ${path.join(project, 'Blobs')} (npm run examples:fetch)`);
    const blobBytes = [...new Set(read.refs)].reduce((n, h) => n + blob(h)!.byteLength, 0);
    await inflatePayloads([read.value], blobSource(blob));
    return { data: readElementModelData(read.value?.nodeJson?.elementModel), blobBytes };
}

async function fromIfc(file: string, bytes: Uint8Array): Promise<ElementModelData> {
    // web-ifc is Studio's dependency (applications/node_modules), not the repository root's: found from Studio.
    const studio = createRequire(path.resolve(__dirname, '../../applications/studio/package.json'));
    const { IfcAPI } = await import(pathToFileURL(studio.resolve('web-ifc')).href) as typeof import('web-ifc');
    const webIfc = webIfcBackend(readerSlot(async () => {
        const api = new IfcAPI();
        await api.Init(undefined, true);
        return api as unknown as IfcReader;
    }));
    const read = await readIfcWithFallback(bytes, () => {}, [webIfc, ifcLiteBackend]);
    return elementModelDataFromBatches(read.batches, read.elements, read.origin,
        { file: path.basename(file), schema: read.schema, report: read.report, ...(read.georef ? { georef: read.georef } : {}) });
}

/**
 * The model asset Studio saves for `data` (the node's `elementModel` as ElementModelNode.serialize writes it, then the
 * folder codec): its JSON and its blobs. No node is made: its batches would stay in the shared geometry the tools measure.
 */
async function savedSize(data: ElementModelData): Promise<{ savedBytes: number; savedJsonBytes: number }> {
    const nodeJson = { id: 'model', name: 'Model', type: 'elementModel', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
                       children: [], variables: {}, elementModel: serializeElementModelData(data) };
    const encoded = await encodeAsset({ kind: 'model', guid: 'model', record: { id: 'model', name: 'Model', nodeJson, textureIds: [], materialIds: [] } });
    const json = typeof encoded.content === 'string' ? new TextEncoder().encode(encoded.content).byteLength : encoded.content.byteLength;
    let blobs = 0;
    for (const b of encoded.blobs.values()) blobs += b.byteLength;
    return { savedBytes: json + blobs, savedJsonBytes: json };
}

/** `arg` as files: a comma list, each a file or a folder (every model file in it). */
export function modelFiles(arg: string): string[] {
    const out: string[] = [];
    for (const part of arg.split(',').filter(Boolean)) {
        const at = path.resolve(part);
        if (!existsSync(at)) throw new Error(`No such file or folder: ${part}`);
        if (statSync(at).isDirectory()) {
            for (const name of readdirSync(at).sort())
                if (/\.(cleoelements|model|ifc|ifczip)$/i.test(name)) out.push(path.join(at, name));
        } else out.push(at);
    }
    return out;
}
