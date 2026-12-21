import { describe, expect, it } from 'vitest';
import * as Core from '../src/cleoCore';
import * as Full from '../src/cleo';
import * as Decorators from '../src/decorators';
import report from './api/publicApi.json';

// tests/api/publicApi.json is the reviewed list of what `cleo`, `cleo/cleoCore` and `cleo/decorators` export
// (tools/apiReport.mjs writes it from the sources; `npm run api:check` compares types too). This checks the
// values each entry point exports at runtime against it, without a type-checker.
const VALUE_KINDS = new Set(['class', 'function', 'const', 'enum', 'namespace']);
const valuesIn = (rows: Record<string, string>) =>
    Object.entries(rows).filter(([, v]) => VALUE_KINDS.has(v.split(' ')[0])).map(([n]) => n).sort();
const runtimeNames = (mod: object) => Object.keys(mod).filter(n => n !== 'default').sort();

describe('the public API report', () => {
    it.each([
        ['cleoCore', Core],
        ['cleo', Full],
        ['decorators', Decorators],
    ] as const)('lists exactly the values %s exports', (entry, mod) => {
        const listed = valuesIn((report as Record<string, Record<string, string>>)[entry]);
        const actual = runtimeNames(mod);
        const missing = actual.filter(n => !listed.includes(n));
        const stale = listed.filter(n => !actual.includes(n));
        expect({ missing, stale }, 'run `npm run api:report`, review tests/api/publicApi.json and commit it').toEqual({ missing: [], stale: [] });
    });

    it('keeps the runtime a subset of the full engine, in the same class', () => {
        const r = report as Record<string, Record<string, string>>;
        for (const [name, row] of Object.entries(r.cleoCore)) {
            expect(r.cleo[name], name).toBe(row);
        }
    });
});
