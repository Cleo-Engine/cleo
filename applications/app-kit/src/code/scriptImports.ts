// Adding names to a script's imports: what a helper, a dropped node or an override needs from 'cleo' and
// 'cleo/decorators'. Pure text work (tests/scriptHelpers.test.ts). The result is ONE edit, spanning only what
// changed in the import lines, so it can sit beside other edits of the same Monaco operation (a field
// declared in the class, a reference written at the drop point) without overlapping them.

/** Module -> the names it must export to the script: `{ cleo: ['LightNode'], 'cleo/decorators': ['node'] }`. */
export type ImportNeeds = Readonly<Record<string, readonly string[]>>;

/** Replace `source.slice(start, end)` with `text`. */
export interface TextEdit { start: number; end: number; text: string }

// Any import statement: its clause holds no quotes, so the first quoted string is its module.
const ANY_IMPORT = /^[ \t]*import\b[^'"]*(['"])[^'"\n]*\1[ \t]*;?/gm;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * `source` with every comment blanked to spaces (newlines kept), the same length, so offsets found in it hold
 * for `source`: an import quoted in a comment (a new script's header shows one) is not taken for the real one.
 */
function codeOf(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') {
      const j = source.indexOf('\n', i) < 0 ? n : source.indexOf('\n', i);
      out += ' '.repeat(j - i);
      i = j;
    } else if (c === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      const j = close < 0 ? n : close + 2;
      out += source.slice(i, j).replace(/[^\r\n]/g, ' ');
      i = j;
    } else if (c === "'" || c === '"' || c === '`') {
      // A string is code: kept as it is, so a `//` inside one starts no comment.
      let j = i + 1;
      while (j < n && source[j] !== c && !(c !== '`' && source[j] === '\n')) j += source[j] === '\\' ? 2 : 1;
      j = Math.min(n, j + 1);
      out += source.slice(i, j);
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The local names an import clause binds: `a, b as c, type D` -> a, c, D. */
function boundNames(clause: string): string[] {
  return clause.split(',').map(s => s.trim()).filter(Boolean)
    .map(s => s.split(/\s+as\s+/).pop()!.replace(/^type\s+/, '').trim());
}

/** Every name the script's imports bind already, whatever module they come from. */
export function importedNames(source: string): Set<string> {
  const out = new Set<string>();
  for (const m of codeOf(source).matchAll(/\bimport\s+(?:type\s+)?(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\{([^}]*)\})?\s*(?:\*\s*as\s+([A-Za-z_$][\w$]*))?\s*from\b/g)) {
    if (m[1]) out.add(m[1]);
    if (m[2]) for (const n of boundNames(m[2])) out.add(n);
    if (m[3]) out.add(m[3]);
  }
  return out;
}

/** `source` with `names` imported from `module`: into the braces of its import, or a new line. */
function addTo(source: string, module: string, names: readonly string[]): string {
  const have = importedNames(source);
  const missing = [...new Set(names)].filter(n => !have.has(n));
  if (!missing.length) return source;
  // Searched with the comments blanked; same offsets, so the edit is made in `source`.
  const code = codeOf(source);

  // `import { a } from 'module'` (not `import type`, whose names cannot be used as values).
  const existing = new RegExp(`\\bimport\\s*\\{([^}]*)\\}\\s*from\\s*(['"])${escapeRe(module)}\\2`).exec(code);
  if (existing) {
    const open = existing.index + existing[0].indexOf('{') + 1;
    const clause = existing[1];
    const trimmed = clause.replace(/[\s,]*$/, '');
    const at = open + trimmed.length;
    const text = trimmed.trim() ? `, ${missing.join(', ')}` : ` ${missing.join(', ')} `;
    return source.slice(0, at) + text + source.slice(at);
  }

  // A new line: under the engine's import for the decorators, else under the last import, else at the top.
  let after = -1;
  let quote = "'";
  for (const m of code.matchAll(ANY_IMPORT)) {
    quote = m[1];
    if (module !== 'cleo' && /(['"])cleo\1/.test(m[0])) { after = m.index! + m[0].length; break; }
    after = m.index! + m[0].length;
  }
  const line = `import { ${missing.join(', ')} } from ${quote}${module}${quote}`;
  if (after < 0) return `${line}\n${source.startsWith('\n') || !source ? '' : '\n'}${source}`;
  const eol = source[after] === '\r' ? '\r\n' : '\n';
  return source.slice(0, after) + eol + line + source.slice(after);
}

/**
 * `source` with every name of `needs` imported ('cleo' first, so 'cleo/decorators' can go under it), and each
 * of `lines` (whole import statements: `import Door from '@/Doors/Door'`) under the last import, unless the
 * script has that line already.
 */
export function addImports(source: string, needs: ImportNeeds, lines: readonly string[] = []): string {
  const modules = Object.keys(needs).sort((a, b) => (a === 'cleo' ? -1 : b === 'cleo' ? 1 : 0));
  let out = source;
  for (const module of modules) if (needs[module]?.length) out = addTo(out, module, needs[module]);
  for (const line of lines) {
    if (out.split(/\r?\n/).some(l => l.trim().replace(/;$/, '') === line.trim().replace(/;$/, ''))) continue;
    let after = -1;
    for (const m of codeOf(out).matchAll(ANY_IMPORT)) after = m.index! + m[0].length;
    out = after < 0 ? `${line}\n${out.startsWith('\n') || !out ? '' : '\n'}${out}` : `${out.slice(0, after)}\n${line}${out.slice(after)}`;
  }
  return out;
}

/** The one edit that imports `needs` (and `lines`) into `source`: the changed span only; null if nothing is missing. */
export function importEdit(source: string, needs: ImportNeeds, lines: readonly string[] = []): TextEdit | null {
  const next = addImports(source, needs, lines);
  if (next === source) return null;
  let start = 0;
  while (start < source.length && source[start] === next[start]) start++;
  let tail = 0;
  while (tail < source.length - start && source[source.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  return { start, end: source.length - tail, text: next.slice(start, next.length - tail) };
}
