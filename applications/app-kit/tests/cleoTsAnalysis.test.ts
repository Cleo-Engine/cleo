import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import {
  EDITOR_ORIGINS, TOKEN_MODIFIERS, TOKEN_TYPES, cursorContext, semanticTokens, symbolAt,
} from '../src/code/cleoTsAnalysis';
import { encodeTokens } from '../src/code/semanticTokens';

// The worker's analysis run on the real TypeScript, over a small stand-in for the engine's declaration tree at
// the place the editor loads it (node_modules/cleo), so the engine/own/lib split is the editor's own.
const ENGINE = `
export type ClipName = string & { __pick?: 'clip' };
export declare class Node {
  name: string;
  readonly parent: Node | null;
  position: number[];
  findNode(name: string): Node | undefined;
  play(clip: ClipName): void;
  playAll(clips: ClipName[]): void;
  /** Once, on the first spawn. */
  onStart(): void;
  onUpdate(delta: number, time: number): void;
  /** This node's body started touching another. */
  onCollision(other: Node): void;
}
export declare class LightNode extends Node { intensity: number; }
export declare class SoundNode extends Node {
  /** Plays when Play On Start is set. */
  onStart(): void;
}
export declare const Game: { loadScene(name: string): void };
`;
const DECORATORS = `export declare function child(name: string): any;
export declare function onEvent(name: string | readonly string[]): any;`;
const SCRIPT = `import { Node, LightNode, Game } from 'cleo'
import { child, onEvent } from 'cleo/decorators'

class Helper {}

export default class Player extends Node {
  @child('Lamp') lamp: LightNode
  speed = 3

  onStart() {
    super.onStart()
    this.play('')
    Math.max(1, 2)
  }

  onUpdate(delta: number) {
    this.position
    this.speed
    this.jump()
    Game.loadScene('x')
  }

  jump() {}
  onHit() {}
  @onEvent(['lights:Flash', 'fx:B']) light() {}
  many() { this.playAll(['', 'b']) }
}
`;

const FILES = new Map<string, string>([
  ['/node_modules/cleo/package.json', '{ "name": "cleo", "types": "index.d.ts" }'],
  ['/node_modules/cleo/index.d.ts', ENGINE],
  ['/node_modules/cleo/decorators.d.ts', DECORATORS],
  ['/project/Player.ts', SCRIPT],
]);

function hostOf(options: ts.CompilerOptions): ts.CompilerHost {
  const base = ts.createCompilerHost(options, true);
  return {
    ...base,
    getCurrentDirectory: () => '/',
    fileExists: f => FILES.has(f) || base.fileExists(f),
    readFile: f => FILES.get(f) ?? base.readFile(f),
    directoryExists: d => [...FILES.keys()].some(k => k.startsWith(d.endsWith('/') ? d : `${d}/`)) || (base.directoryExists?.(d) ?? false),
    getSourceFile: (f, lang) => {
      const text = FILES.get(f);
      return text !== undefined ? ts.createSourceFile(f, text, lang, true) : base.getSourceFile(f, lang);
    },
  };
}

function program(): { program: ts.Program; file: ts.SourceFile } {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Node10,
    lib: ['lib.es2020.d.ts'], strict: false, skipLibCheck: true,
  };
  const p = ts.createProgram(['/project/Player.ts'], options, hostOf(options));
  return { program: p, file: p.getSourceFile('/project/Player.ts')! };
}

const HANDLERS = new Set(['onStart', 'onUpdate', 'onCollision', 'onHit']);
const { program: prog, file } = program();

/** Every token as `text: type.modifiers`, in order. */
function tokens(): { text: string; at: number; style: string }[] {
  const flat = semanticTokens(ts, prog, file, EDITOR_ORIGINS, HANDLERS);
  const out = [];
  for (let i = 0; i < flat.length; i += 4) {
    const mods = TOKEN_MODIFIERS.filter((_, b) => flat[i + 3] & (1 << b));
    out.push({ text: SCRIPT.slice(flat[i], flat[i] + flat[i + 1]), at: flat[i], style: [TOKEN_TYPES[flat[i + 2]], ...mods].join('.') });
  }
  return out;
}

/** The style of the n-th (0-based) token spelled `text` after `after`. */
function styleOf(text: string, after = '', n = 0): string | undefined {
  const from = after ? SCRIPT.indexOf(after) : 0;
  return tokens().filter(t => t.text === text && t.at >= from)[n]?.style;
}

/** The offset just after `marker` in the script. */
function at(marker: string, delta = 0): number {
  const i = SCRIPT.indexOf(marker);
  if (i < 0) throw new Error(`no ${marker}`);
  return i + marker.length + delta;
}

describe('semantic tokens', () => {
  it('tells the engine apart from the script and from the language', () => {
    expect(styleOf('Node', 'extends')).toBe('class.engine');
    expect(styleOf('LightNode', 'lamp')).toBe('class.engine');
    expect(styleOf('Helper')).toBe('class.declaration');
    expect(styleOf('Player')).toBe('class.declaration');
    expect(styleOf('play')).toBe('method.engine');
    expect(styleOf('position')).toBe('property.engine');
    expect(styleOf('Game', '    Game')).toBe('variable.engine.readonly');
    expect(styleOf('loadScene')).toBe('method.engine');
    expect(styleOf('Math')).toBe('variable.lib');
    expect(styleOf('max')).toBe('method.lib');
  });

  it("colours the script's own members as its own", () => {
    expect(styleOf('lamp')).toBe('property.declaration');
    expect(styleOf('speed', 'onUpdate')).toBe('property');
    expect(styleOf('jump')).toBe('method');
    expect(styleOf('delta')).toBe('parameter.declaration');
  });

  it('marks decorators and the handlers the engine calls', () => {
    expect(styleOf('child', '@')).toBe('decorator');
    expect(styleOf('onStart', 'speed')).toBe('lifecycle.declaration');
    expect(styleOf('onStart', 'super.')).toBe('lifecycle.engine');
    expect(styleOf('onUpdate')).toBe('lifecycle.declaration');
    // A handler-shaped name the engine does not declare is a plain method of the script's.
    expect(styleOf('onHit')).toBe('method.declaration');
  });

  it('encodes to Monaco line/column deltas', () => {
    const lineStarts = [0];
    for (let i = 0; i < SCRIPT.length; i++) if (SCRIPT[i] === '\n') lineStarts.push(i + 1);
    const positionAt = (offset: number) => {
      let line = 0;
      while (line + 1 < lineStarts.length && lineStarts[line + 1] <= offset) line++;
      return { lineNumber: line + 1, column: offset - lineStarts[line] + 1 };
    };
    const flat = semanticTokens(ts, prog, file, EDITOR_ORIGINS, HANDLERS);
    const data = encodeTokens(flat, positionAt);
    expect(data.length).toBe((flat.length / 4) * 5);
    // Decoding the deltas lands every token back on its offset.
    let line = 0, char = 0;
    for (let i = 0, k = 0; i < data.length; i += 5, k += 4) {
      line += data[i];
      char = data[i] === 0 ? char + data[i + 1] : data[i + 1];
      expect(lineStarts[line] + char).toBe(flat[k]);
    }
  });

  it('drops an out-of-order token rather than corrupting the stream', () => {
    const data = encodeTokens([10, 1, 0, 0, 5, 1, 0, 0], o => ({ lineNumber: 1, column: o + 1 }));
    expect([...data]).toEqual([0, 10, 1, 0, 0]);
  });
});

describe('cursor context', () => {
  it('knows a method body, its class and what is left to override', () => {
    const ctx = cursorContext(ts, prog, file, at('super.onStart()'), EDITOR_ORIGINS, HANDLERS);
    expect(ctx.where).toBe('method');
    expect(ctx.className).toBe('Player');
    expect(ctx.baseName).toBe('Node');
    expect(ctx.memberIndent).toBe('  ');
    expect(ctx.members).toEqual(expect.arrayContaining(['lamp', 'speed', 'findNode', 'position']));
    expect(SCRIPT.slice(0, ctx.fieldInsert)).toMatch(/speed = 3$/);
    expect(ctx.overridable.map(o => o.name)).toEqual(['onCollision']);
    expect(ctx.overridable[0]).toMatchObject({ params: 'other: Node', args: 'other', returns: '', declaredIn: 'Node', callsSuper: false, types: ['Node'] });
    expect(ctx.overridable[0].doc).toMatch(/started touching/);
  });

  it("asks an override to call super where an engine class implements the handler", () => {
    const src = "import { SoundNode } from 'cleo'\nexport default class S extends SoundNode {\n  x = 1\n}\n";
    FILES.set('/project/S.ts', src);
    const p = ts.createProgram(['/project/S.ts'], prog.getCompilerOptions(), hostOf(prog.getCompilerOptions()));
    const ctx = cursorContext(ts, p, p.getSourceFile('/project/S.ts')!, src.indexOf('x = 1'), EDITOR_ORIGINS, HANDLERS);
    const onStart = ctx.overridable.find(o => o.name === 'onStart')!;
    expect(onStart).toMatchObject({ declaredIn: 'SoundNode', callsSuper: true });
    expect(ctx.overridable.find(o => o.name === 'onUpdate')).toMatchObject({ declaredIn: 'Node', callsSuper: false, types: [] });
  });

  it('knows the space between members and the module around the class', () => {
    expect(cursorContext(ts, prog, file, at('speed = 3\n'), EDITOR_ORIGINS, HANDLERS).where).toBe('class');
    const top = cursorContext(ts, prog, file, 3, EDITOR_ORIGINS, HANDLERS);
    expect(top.where).toBe('module');
    expect(top.className).toBe('Player'); // the default export, though Helper comes first
  });

  it("reads a string argument's call, receiver and name kind", () => {
    const play = cursorContext(ts, prog, file, at("this.play('"), EDITOR_ORIGINS, HANDLERS).string;
    expect(play).toMatchObject({ callee: 'play', receiver: 'this', engine: true, decorator: false, argIndex: 0, pick: 'clip', text: '' });
    const lamp = cursorContext(ts, prog, file, at("@child('La"), EDITOR_ORIGINS, HANDLERS).string;
    expect(lamp).toMatchObject({ callee: 'child', decorator: true, engine: true, text: 'Lamp' });
    expect(SCRIPT.slice(lamp!.start, lamp!.end)).toBe('Lamp');
    const scene = cursorContext(ts, prog, file, at("loadScene('"), EDITOR_ORIGINS, HANDLERS).string;
    expect(scene).toMatchObject({ callee: 'loadScene', receiver: 'Game', engine: true });
    expect(scene!.pick).toBeUndefined();
  });

  it('reads a string inside an array argument as that argument', () => {
    const second = cursorContext(ts, prog, file, at("'fx:"), EDITOR_ORIGINS, HANDLERS).string;
    expect(second).toMatchObject({ callee: 'onEvent', decorator: true, engine: true, argIndex: 0, inArray: true, text: 'fx:B' });
    const clip = cursorContext(ts, prog, file, at("this.playAll(['"), EDITOR_ORIGINS, HANDLERS).string;
    expect(clip).toMatchObject({ callee: 'playAll', receiver: 'this', argIndex: 0, inArray: true, pick: 'clip' });
    expect(cursorContext(ts, prog, file, at("this.play('"), EDITOR_ORIGINS, HANDLERS).string?.inArray).toBeUndefined();
  });
});

describe('symbol under the cursor', () => {
  it('names the declaring class and whether the engine owns it', () => {
    expect(symbolAt(ts, prog, file, at('this.pl'), EDITOR_ORIGINS, HANDLERS)).toMatchObject({ name: 'play', container: 'Node', engine: true, kind: 'method', decorator: false });
    expect(symbolAt(ts, prog, file, at('this.spe'), EDITOR_ORIGINS, HANDLERS)).toMatchObject({ name: 'speed', container: 'Player', engine: false });
    expect(symbolAt(ts, prog, file, at('@chi'), EDITOR_ORIGINS, HANDLERS)).toMatchObject({ name: 'child', engine: true, decorator: true });
    // At the end of a name still finds it.
    expect(symbolAt(ts, prog, file, at('this.jump'), EDITOR_ORIGINS, HANDLERS)).toMatchObject({ name: 'jump' });
    expect(symbolAt(ts, prog, file, at('speed = 3', 1), EDITOR_ORIGINS, HANDLERS)).toBeNull();
  });
});
