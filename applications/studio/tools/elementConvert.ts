// An IFC file converted to a streamable Element Model file (`.cleoelements`, src/elements/elementFile.ts), without
// Studio: what a server runs on the models it hosts for Element Models bound to them by Data Bindings
// (docs/studio/elements.md › Models from live data). The same reader and batching as Studio's import.
//
//   cd applications/studio && npx vite-node tools/elementConvert.ts <in.ifc> [out.cleoelements]
//
// Prints what it made: elements, batches, triangles and the file's size.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { IfcAPI } from 'web-ifc';
import { readIfcFile, type IfcReader } from '../src/utils/ifcRead';
import { writeElementFile, ELEMENT_FILE_EXTENSION } from '../../../src/elements/elementFile';
import { importReportSummary } from '../../../src/elements/importReport';

const [input, outArg] = process.argv.slice(2);
if (!input) {
    console.error('Usage (in applications/studio): npx vite-node tools/elementConvert.ts <in.ifc> [out.cleoelements]');
    process.exit(2);
}
const out = outArg ?? input.replace(/\.ifc(zip)?$/i, '') + ELEMENT_FILE_EXTENSION;
const api = new IfcAPI();
await api.Init(undefined, true);
const started = performance.now();
let lastStage = '';
const read = await readIfcFile(api as unknown as IfcReader, new Uint8Array(readFileSync(input)), (_f, stage) => {
    if (stage !== lastStage) { lastStage = stage; process.stderr.write(`${stage}\n`); }
});
const bytes = writeElementFile(read.batches, read.elements, read.origin, { file: path.basename(input), schema: read.schema, report: read.report, ...(read.georef ? { georef: read.georef } : {}) });
writeFileSync(out, bytes);
console.log(JSON.stringify({
    out, elements: read.elements.globalIds.length, batches: read.batches.length, triangles: read.triangles,
    report: importReportSummary(read.report), issues: read.report.issues.map(i => `${i.level} ${i.code} x${i.count}`),
    bytes: bytes.byteLength, seconds: +((performance.now() - started) / 1000).toFixed(2),
}));
