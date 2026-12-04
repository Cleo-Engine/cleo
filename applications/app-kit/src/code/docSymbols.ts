// From a name in a script to the place in the docs that explains it: what the hover's docs link and F1 in the
// script editor open. Built from the docs' own markdown, so a new heading or table row is found without a list
// to keep. Pure (tests/docSymbols.test.ts runs it on the real docs).
//
// Where a name is found, strongest first:
//   - a heading that names it in code (`### Paths: \`getNode\``) or is the name (`## LightNode`);
//   - a table row whose first cell names it (`| \`Game\`, \`setGameHost\` | … |`);
//   - a signature line in a code block (`Input.vector(action: string): [number, number]`);
//   - a mention in code in a paragraph (`this.listen`): only good enough with its class named too.
// Scripting pages win over reference pages, and those over the rest, at the same strength.
import { slugify } from '../docs/parseDocs';
import type { DocTarget } from '../docs/viewer/docsViewerStore';

const enum Strength { Mention = 1, Signature = 2, Row = 3, Heading = 4 }

interface Hit { page: string; line: number; anchor?: string; strength: Strength }

export interface DocSymbolIndex {
  /** Key (`getNode`, `Node.findNode`, `@child`) -> where it is explained, best first. */
  hits: Map<string, Hit[]>;
}

/** What the editor knows of the name (cleoTsAnalysis.SymbolInfo). */
export interface DocSymbolQuery {
  name: string;
  container?: string;
  decorator?: boolean;
  /** The page that explains it best, when it says so (a heading, row or signature): `scripting/lifecycle` for a handler. */
  prefer?: string;
}

/**
 * Pages for the engine's facades and base classes, which no heading names by themselves: their own page,
 * at the heading that introduces them.
 */
const HOME: Readonly<Record<string, DocTarget>> = {
  Node: { page: 'scripting/node-api' },
  Scene: { page: 'scripting/scene-and-game', anchor: 'the-scene' },
  Game: { page: 'scripting/scene-and-game', anchor: 'the-game-facade' },
  Input: { page: 'scripting/input', anchor: 'the-facade' },
  SaveGame: { page: 'scripting/save-game', anchor: 'the-savegame-facade' },
  Events: { page: 'scripting/events' },
  GameEvents: { page: 'scripting/events', anchor: 'without-decorators' },
  Logger: { page: 'scripting/math-and-utils', anchor: 'logging' },
  MathUtils: { page: 'scripting/math-and-utils', anchor: 'the-rest-of-mathutils' },
  Vec: { page: 'scripting/math-and-utils', anchor: 'vectors-and-matrices' },
  SoundNode: { page: 'scripting/audio', anchor: 'playing-a-sound' },
  CharacterNode: { page: 'scripting/characters-and-controllers' },
  ControllerNode: { page: 'scripting/characters-and-controllers' },
  ActionState: { page: 'scripting/input', anchor: 'push-instead-of-poll' },
};

const IDENT = /^[A-Za-z_$][\w$]*$/;

function pageRank(page: string): number {
  return page.startsWith('scripting/') ? 0 : page.startsWith('reference/') ? 1 : 2;
}

/** The keys a span of code names: `this.getNode('x')` -> getNode; `Input.vector` -> vector, Input.vector; `@child('X')` -> @child. */
export function codeKeys(span: string): string[] {
  const text = span.trim();
  const deco = /^@([A-Za-z_$][\w$]*)/.exec(text);
  if (deco) return [`@${deco[1]}`];
  // Up to the first call, generic, type or space: `scene.physics.raycast(from, to)` -> scene.physics.raycast.
  const head = /^(?:static\s+|readonly\s+|get\s+|set\s+|async\s+)*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/.exec(text);
  if (!head) return [];
  const parts = head[1].split('.');
  const last = parts[parts.length - 1];
  const keys = [last];
  const owner = parts[parts.length - 2];
  if (owner && /^[A-Z]/.test(owner)) keys.push(`${owner}.${last}`);
  return keys;
}

// A declaration in a code block: `name(args): Type`, `name: Type` (a type, not an example's value: an object
// literal's `position: at,` is not one), or a bare `name()` alone on its line.
const SIGNATURE = /^\s*(?:static\s+|readonly\s+|get\s+|set\s+|async\s+)*((?:[A-Z][\w$]*\.)?[A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*(?:\([^)]*\)\s*:|\??\s*:\s*(?:string|number|boolean|unknown|any|void|null|readonly\b|Readonly\b|[A-Z][\w$]*|\(|\{|\[\s*number|'[^']*'\s*\|)(?!.*,\s*$)|\(\s*\)\s*;?\s*(?:\/\/|$))/;

/** The docs index for names. `sources` is page id -> markdown, as docIndex.getDocSource serves them. */
export function buildDocSymbols(sources: Readonly<Record<string, string>>): DocSymbolIndex {
  const hits = new Map<string, Hit[]>();
  const add = (key: string, hit: Hit) => {
    const list = hits.get(key);
    if (!list) { hits.set(key, [hit]); return; }
    // One per page and strength: the first.
    if (!list.some(h => h.page === hit.page && h.strength >= hit.strength)) list.push(hit);
  };

  for (const [page, markdown] of Object.entries(sources)) {
    const lines = markdown.split(/\r?\n/);
    let fence: string | null = null;
    let anchor: string | undefined;
    lines.forEach((raw, i) => {
      const line = i + 1;
      const fenceMark = /^\s*(```+|~~~+)(\w*)/.exec(raw);
      if (fenceMark) {
        if (fence === null) fence = fenceMark[2] || 'text';
        else fence = null;
        return;
      }
      if (fence !== null) {
        if (!/^(ts|typescript|js|javascript|text)$/.test(fence)) return;
        const sig = SIGNATURE.exec(raw);
        if (sig && !/^\s*(if|for|while|return|const|let|var|case|import|export|new|await)\b/.test(raw)) {
          for (const key of codeKeys(sig[1])) add(key, { page, line, anchor, strength: Strength.Signature });
        }
        return;
      }
      const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
      if (heading) {
        anchor = slugify(heading[2]);
        const spans = [...heading[2].matchAll(/`([^`]+)`/g)].map(m => m[1]);
        const plain = heading[2].replace(/`[^`]*`/g, '').trim();
        if (IDENT.test(plain) && /^[A-Z]/.test(plain)) spans.push(plain);
        for (const span of spans) for (const key of codeKeys(span)) add(key, { page, line, anchor, strength: Strength.Heading });
        return;
      }
      const row = /^\s*\|([^|]*)\|/.exec(raw);
      if (row && !/^\s*\|\s*-/.test(raw)) {
        for (const m of row[1].matchAll(/`([^`]+)`/g)) for (const key of codeKeys(m[1])) add(key, { page, line, anchor, strength: Strength.Row });
        return;
      }
      for (const m of raw.matchAll(/`([^`]+)`/g)) for (const key of codeKeys(m[1])) add(key, { page, line, anchor, strength: Strength.Mention });
    });
  }

  for (const list of hits.values()) list.sort((a, b) => b.strength - a.strength || pageRank(a.page) - pageRank(b.page));
  return { hits };
}

function targetOf(hit: Hit): DocTarget {
  // A heading opens at its anchor; anything else scrolls to its own line.
  return hit.strength === Strength.Heading && hit.anchor ? { page: hit.page, anchor: hit.anchor } : { page: hit.page, line: hit.line };
}

/** Where the docs explain `query`, or null when they do not say. */
export function findSymbolDoc(index: DocSymbolIndex, query: DocSymbolQuery): DocTarget | null {
  const best = (key: string, min: Strength = Strength.Mention): Hit | undefined => index.hits.get(key)?.find(h => h.strength >= min);
  if (query.decorator) {
    const hit = best(`@${query.name}`);
    return hit ? targetOf(hit) : null;
  }
  if (query.container) {
    const hit = best(`${query.container}.${query.name}`);
    if (hit) return targetOf(hit);
  }
  if (query.prefer) {
    const hit = index.hits.get(query.name)?.find(h => h.page === query.prefer && h.strength >= Strength.Signature);
    if (hit) return targetOf(hit);
  }
  if (!query.container && HOME[query.name]) return HOME[query.name];
  // A bare name: a heading, row or signature says it is this one; a mention alone is too loose for a member
  // (every page writes `name` or `position` somewhere).
  const hit = best(query.name, query.container ? Strength.Signature : Strength.Row);
  if (hit) return targetOf(hit);
  if (query.container) return HOME[query.container] ?? (best(query.container, Strength.Row) ? targetOf(best(query.container, Strength.Row)!) : null);
  return null;
}
