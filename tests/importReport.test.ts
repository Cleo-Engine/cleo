import { describe, expect, it } from 'vitest';
import { IMPORT_ISSUE_EXAMPLES, ImportIssues, importReportSummary, parseImportReport } from '../src/elements/importReport';

// What reading a BIM file left out (src/elements/importReport.ts): counted by kind, a few examples each, errors first.

describe('import issues', () => {
    it('counts each kind once, with a few examples and no repeats', () => {
        const issues = new ImportIssues();
        for (let i = 0; i < 20; i++) issues.note('geometry-failed', 'warning', 'Failed.', 100 + (i % 7));
        issues.note('no-geometry', 'info', 'None.', 'GUID');
        issues.note('nothing-drawn', 'error', 'Nothing.');
        const list = issues.list();
        expect(list.map(i => i.code)).toEqual(['nothing-drawn', 'geometry-failed', 'no-geometry']);
        expect(list[1].count).toBe(20);
        expect(list[1].examples).toEqual(['#100', '#101', '#102', '#103', '#104'].slice(0, IMPORT_ISSUE_EXAMPLES));
        expect(issues.count('no-geometry')).toBe(1);
    });

    it('sums a report up in a line, warnings counted but not notes', () => {
        expect(importReportSummary({
            reader: 'web-ifc', elements: 1204, drawn: 1180,
            issues: [{ code: 'a', level: 'warning', message: '', count: 3, examples: [] }, { code: 'b', level: 'info', message: '', count: 1, examples: [] }],
        })).toBe('1,204 elements, 1,180 drawn; 1 warning');
    });

    it('reads a saved report back, and nothing from what is not one', () => {
        expect(parseImportReport(null)).toBeUndefined();
        expect(parseImportReport({ reader: 'x', elements: 2, drawn: 1, issues: [{ code: 'c', level: 'odd', count: '4', examples: ['a', 5] }, 7] }))
            .toEqual({ reader: 'x', elements: 2, drawn: 1, issues: [{ code: 'c', level: 'info', message: 'c', count: 4, examples: ['a'] }] });
    });
});
