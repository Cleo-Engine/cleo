// What reading a CAD or BIM file into an Element Model left out or could not read, kept with the model
// (`ElementModelData.source.report`) so its card can say so long after the import: a line the reader could not parse,
// an element whose geometry failed, a property of a kind that is not kept. Each kind of issue is counted once with a
// few examples, so a file with ten thousand of one problem reports it in one line. Pure: no engine, no GL.

export type ImportIssueLevel = 'info' | 'warning' | 'error';

export interface ImportIssue {
    /** What kind of issue (`geometry-failed`, `duplicate-global-id`): stable, for tests and tools. */
    code: string;
    level: ImportIssueLevel;
    /** What it means, in a sentence. */
    message: string;
    count: number;
    /** A few of the lines or elements it is about (`#123`, a GlobalId, a property's name). */
    examples: string[];
}

export interface ImportReport {
    /** The reader that read it (`web-ifc 0.0.81`). */
    reader: string;
    /** Elements in the table, and how many of them have geometry. */
    elements: number;
    drawn: number;
    issues: ImportIssue[];
}

/** Examples kept per issue. */
export const IMPORT_ISSUE_EXAMPLES = 5;

const LEVEL_ORDER: Record<ImportIssueLevel, number> = { error: 0, warning: 1, info: 2 };

/** Gathers issues while a file is read. */
export class ImportIssues {
    private readonly _issues = new Map<string, ImportIssue>();

    /** Counts one issue of kind `code` (its message and level from its first note), keeping `example` if few are kept yet. */
    note(code: string, level: ImportIssueLevel, message: string, example?: string | number): void {
        let issue = this._issues.get(code);
        if (!issue) this._issues.set(code, issue = { code, level, message, count: 0, examples: [] });
        issue.count++;
        if (example !== undefined && issue.examples.length < IMPORT_ISSUE_EXAMPLES) {
            const text = typeof example === 'number' ? `#${example}` : example;
            if (!issue.examples.includes(text)) issue.examples.push(text);
        }
    }

    count(code: string): number {
        return this._issues.get(code)?.count ?? 0;
    }

    /** Errors first, then warnings, then notes; the most frequent first within each. */
    list(): ImportIssue[] {
        return [...this._issues.values()].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.count - a.count);
    }
}

/** One line for a progress step or a log: `1,204 elements, 1,180 drawn; 2 warnings`. */
export function importReportSummary(report: ImportReport): string {
    const n = (v: number) => v.toLocaleString('en-US');
    let s = `${n(report.elements)} elements, ${n(report.drawn)} drawn`;
    const warnings = report.issues.filter(i => i.level !== 'info');
    if (warnings.length) s += `; ${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}`;
    return s;
}

/** `raw` as a report, or undefined when it is not one (a model saved before reports, or a hand-made file). */
export function parseImportReport(raw: unknown): ImportReport | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const r = raw as Record<string, unknown>;
    const issues = Array.isArray(r.issues) ? r.issues.flatMap((i): ImportIssue[] => {
        if (!i || typeof i !== 'object') return [];
        const x = i as Record<string, unknown>;
        if (typeof x.code !== 'string') return [];
        const level: ImportIssueLevel = x.level === 'error' || x.level === 'warning' ? x.level : 'info';
        return [{
            code: x.code, level, message: typeof x.message === 'string' ? x.message : x.code,
            count: Number(x.count) || 0,
            examples: Array.isArray(x.examples) ? x.examples.filter((e): e is string => typeof e === 'string').slice(0, IMPORT_ISSUE_EXAMPLES) : [],
        }];
    }) : [];
    return {
        reader: typeof r.reader === 'string' ? r.reader : '',
        elements: Number(r.elements) || 0,
        drawn: Number(r.drawn) || 0,
        issues,
    };
}
