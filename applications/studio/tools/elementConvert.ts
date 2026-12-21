// An IFC file converted to a streamable Element Model file (`.cleoelements`, src/elements/elementFile.ts), without
// Studio: what a server runs on the models it hosts for Element Models bound to them by Data Bindings
// (docs/studio/elements.md › Models from live data). The same reader and batching as Studio's import.
//
//   cd applications/studio && npx vite-node tools/elementConvert.ts <in.ifc|in.ifczip> [out.cleoelements] [--reader ifc-lite]
//
// web-ifc reads it, and IFClite when web-ifc cannot (utils/ifcBackends.ts); `--reader ifc-lite` tries IFClite first.
// Prints what it made: elements, batches, triangles, the file's size and its import report.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { IfcAPI } from 'web-ifc';
import type { IfcReader } from '../src/utils/ifcRead';
import { readerSlot } from '../src/utils/ifcReaders';
import { ifcLiteBackend, readIfcWithFallback, webIfcBackend } from '../src/utils/ifcBackends';
import { writeElementFile, ELEMENT_FILE_EXTENSION } from '../../../src/elements/elementFile';
import { importReportSummary } from '../../../src/elements/importReport';

const args = process.argv.slice(2);
const readerAt = args.indexOf('--reader');
const preferLite = readerAt >= 0 && /lite/i.test(args[readerAt + 1] ?? '');
const [input, outArg] = args.filter((a, i) => !a.startsWith('--') && (readerAt < 0 || i !== readerAt + 1));
if (!input) {
    console.error('Usage (in applications/studio): npx vite-node tools/elementConvert.ts <in.ifc> [out.cleoelements]');
    process.exit(2);
}
const out = outArg ?? input.replace(/\.ifc(zip)?$/i, '') + ELEMENT_FILE_EXTENSION;
const webIfc = webIfcBackend(readerSlot(async () => {
    const api = new IfcAPI();
    await api.Init(undefined, true);
    return api as unknown as IfcReader;
}));
const started = performance.now();
let lastStage = '';
const read = await readIfcWithFallback(new Uint8Array(readFileSync(input)), (_f, stage) => {
    if (stage !== lastStage) { lastStage = stage; process.stderr.write(`${stage}\n`); }
}, preferLite ? [ifcLiteBackend, webIfc] : [webIfc, ifcLiteBackend]);
const bytes = writeElementFile(read.batches, read.elements, read.origin, { file: path.basename(input), schema: read.schema, report: read.report, ...(read.georef ? { georef: read.georef } : {}) });
writeFileSync(out, bytes);
console.log(JSON.stringify({
    out, elements: read.elements.globalIds.length, batches: read.batches.length, triangles: read.triangles,
    reader: read.report.reader, report: importReportSummary(read.report), issues: read.report.issues.map(i => `${i.level} ${i.code} x${i.count}`),
    bytes: bytes.byteLength, seconds: +((performance.now() - started) / 1000).toFixed(2),
}));
