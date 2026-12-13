// What the script editor asks the TypeScript worker beyond what Monaco's own worker answers: how to colour each
// name (an engine class, an engine method, a handler the engine calls, the script's own members), where the
// cursor is in the class (a method body, between members, inside a string argument), and which symbol is
// under it. Runs in the worker (cleoTs.worker.ts) against the worker's own program; written against a plain
// `ts` namespace and Program so the suite can run it on the real `typescript` package
// (tests/cleoTsAnalysis.test.ts).
//
// Pure: no Monaco, no DOM. Offsets are UTF-16 offsets into the source file, as Monaco's model gives them.
import type * as TS from 'typescript';

type Ts = typeof TS;

/* -------------------------------------------------------------------------- */
/* Semantic tokens                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The token types, in legend order. A theme rule names a type and, after it, the modifiers it cares about:
 * `method.engine` is a method the engine declares, `method` any other.
 */
export const TOKEN_TYPES = [
  'class', 'interface', 'enum', 'type', 'typeParameter', 'namespace',
  'function', 'method', 'property', 'variable', 'parameter', 'enumMember',
  'decorator', 'lifecycle',
] as const;

/**
 * The modifiers, in legend order. Order matters to the theme: Monaco matches `[type, ...modifiers].join('.')`
 * against the rules by dotted prefix, so `engine` comes first and `method.engine.readonly` still finds
 * `method.engine`.
 */
export const TOKEN_MODIFIERS = ['engine', 'lib', 'readonly', 'static', 'declaration'] as const;

export type TokenType = typeof TOKEN_TYPES[number];
export type TokenModifier = typeof TOKEN_MODIFIERS[number];

/** Where a declaration comes from: the engine's .d.ts tree, TypeScript's own lib, or anything else. */
export interface Origins {
  isEngineFile(fileName: string): boolean;
  isLibFile(fileName: string): boolean;
}

/**
 * The script editor's program (cleoTypes.ts): the engine's declarations re-homed under `node_modules/cleo` (and
 * gl-matrix's beside them), the project's generated `.cleo/types/project.d.ts`, TypeScript's `lib.*.d.ts`.
 */
export const EDITOR_ORIGINS: Origins = {
  isEngineFile: name => /\/node_modules\/(cleo|gl-matrix)\//.test(name) || name.endsWith('/.cleo/types/project.d.ts'),
  isLibFile: name => /(^|\/)lib(\.[\w-]+)*\.d\.ts$/.test(name),
};

/** The handlers the engine calls on a node (`onUpdate`, `onCollision`, …): coloured as `lifecycle`. */
export type HandlerNames = ReadonlySet<string>;

/**
 * Every classified name in `file`, flat: `[offset, length, typeIndex, modifierBits, …]`. Sorted by offset, one
 * entry per identifier; names that resolve to nothing (a typo) are left to the grammar's colour.
 */
export function semanticTokens(ts: Ts, program: TS.Program, file: TS.SourceFile, origins: Origins, handlers: HandlerNames): number[] {
  const checker = program.getTypeChecker();
  const out: number[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isIdentifier(node)) {
      const token = classifyIdentifier(ts, checker, node, origins, handlers);
      if (token) out.push(node.getStart(file), node.getWidth(file), TOKEN_TYPES.indexOf(token.type), modifierBits(token.modifiers));
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

function modifierBits(modifiers: readonly TokenModifier[]): number {
  let bits = 0;
  for (const m of modifiers) bits |= 1 << TOKEN_MODIFIERS.indexOf(m);
  return bits;
}

interface Classified { type: TokenType; modifiers: TokenModifier[] }

/** The decorator `@node` the identifier names, if it is one: `@child('X')` or `@save`. */
function isDecoratorName(ts: Ts, id: TS.Identifier): boolean {
  const parent = id.parent;
  if (ts.isDecorator(parent)) return true;
  return ts.isCallExpression(parent) && parent.expression === id && ts.isDecorator(parent.parent);
}

/** The symbol a name stands for, through an import's alias. */
function resolved(ts: Ts, checker: TS.TypeChecker, symbol: TS.Symbol): TS.Symbol {
  if (!(symbol.flags & ts.SymbolFlags.Alias)) return symbol;
  try { return checker.getAliasedSymbol(symbol); } catch { return symbol; }
}

function classifyIdentifier(ts: Ts, checker: TS.TypeChecker, id: TS.Identifier, origins: Origins, handlers: HandlerNames): Classified | null {
  if (isDecoratorName(ts, id)) return { type: 'decorator', modifiers: [] };
  const raw = checker.getSymbolAtLocation(id);
  if (!raw) return null;
  const symbol = resolved(ts, checker, raw);
  const decl = symbol.valueDeclaration ?? symbol.declarations?.[0];
  if (!decl) return null;
  const fileName = decl.getSourceFile().fileName;
  const modifiers: TokenModifier[] = [];
  if (origins.isEngineFile(fileName)) modifiers.push('engine');
  else if (origins.isLibFile(fileName)) modifiers.push('lib');

  const f = symbol.flags;
  const S = ts.SymbolFlags;
  let type: TokenType | null = null;
  // A name with a value and a type meaning (lib's `Math`: an interface and a var) is read by where it stands.
  const asValue = (f & S.Variable) && !inTypePosition(ts, id);
  if (f & S.Class) type = 'class';
  else if (asValue) type = ts.isParameter(decl) ? 'parameter' : 'variable';
  else if (f & S.Interface) type = 'interface';
  else if (f & S.Enum) type = 'enum';
  else if (f & S.TypeAlias) type = 'type';
  else if (f & S.TypeParameter) type = 'typeParameter';
  else if (f & S.EnumMember) type = 'enumMember';
  else if (f & (S.Function)) type = 'function';
  else if (f & S.Method) type = handlers.has(symbol.name) && isHandlerSite(ts, checker, id, symbol, origins) ? 'lifecycle' : 'method';
  else if (f & (S.Property | S.Accessor)) type = 'property';
  else if (f & (S.ValueModule | S.NamespaceModule)) type = 'namespace';
  else if (f & S.Variable) type = ts.isParameter(decl) ? 'parameter' : 'variable';
  if (!type) return null;

  const flags = ts.getCombinedModifierFlags(decl as TS.Declaration);
  if (flags & ts.ModifierFlags.Readonly) modifiers.push('readonly');
  else if (type === 'variable' && ts.isVariableDeclaration(decl) && ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const)) modifiers.push('readonly');
  if (flags & ts.ModifierFlags.Static) modifiers.push('static');
  if ((decl as TS.NamedDeclaration).name === id) modifiers.push('declaration');
  return { type, modifiers };
}

/** True if `id` names a type (`x: Math`, `implements Foo`), not a value. */
function inTypePosition(ts: Ts, id: TS.Identifier): boolean {
  let n: TS.Node = id;
  while (ts.isQualifiedName(n.parent) || ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) n = n.parent;
  const p = n.parent;
  if (ts.isTypeReferenceNode(p)) return true; // `typeof Math` names the value
  return ts.isExpressionWithTypeArguments(p) && ts.isHeritageClause(p.parent) && p.parent.token === ts.SyntaxKind.ImplementsKeyword;
}

/**
 * A handler name is a lifecycle method when the engine declares it (`super.onStart()`) or when a script's class
 * overrides one an engine base declares: a helper of the script's own that happens to be called `onHit` is not.
 */
function isHandlerSite(ts: Ts, checker: TS.TypeChecker, id: TS.Identifier, symbol: TS.Symbol, origins: Origins): boolean {
  for (const decl of symbol.declarations ?? []) {
    if (origins.isEngineFile(decl.getSourceFile().fileName)) return true;
    const cls = decl.parent;
    if (cls && (ts.isClassDeclaration(cls) || ts.isClassExpression(cls)) && engineDeclares(ts, checker, cls, symbol.name, origins)) return true;
  }
  void id;
  return false;
}

/** True if one of the classes `cls` extends, at any depth, is an engine class that declares `name`. */
function engineDeclares(ts: Ts, checker: TS.TypeChecker, cls: TS.ClassLikeDeclaration, name: string, origins: Origins): boolean {
  const type = checker.getTypeAtLocation(cls);
  for (const base of checker.getBaseTypes(type as TS.InterfaceType) ?? []) {
    const prop = base.getProperty(name);
    if (prop?.declarations?.some(d => origins.isEngineFile(d.getSourceFile().fileName))) return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Where the cursor is                                                         */
/* -------------------------------------------------------------------------- */

/** One handler a class could still override: what the editor's Override list shows. */
export interface Overridable {
  name: string;
  /** Its parameter list as the engine writes it: `delta: number, time: number`. */
  params: string;
  /** The parameter names, for a `super` call: `delta, time`. */
  args: string;
  /** `: unknown`, or '' for void. */
  returns: string;
  /** The engine class that declares it. */
  declaredIn: string;
  /**
   * That class overrides a base's (a Sound's onStart plays it): an override must call `super` to keep it.
   * False where the class is the first to declare it (Node's empty handlers, a button's onPress).
   */
  callsSuper: boolean;
  /** The engine types its parameters and return name (`Node`, `ActionState`), for the script's imports. */
  types: string[];
  /** Its doc comment's first paragraph. */
  doc: string;
}

/** A string literal the cursor is in, passed to a call or a decorator. */
export interface StringArgument {
  /** The called name: `getNode`, `findNode`, `vector`, `child`. */
  callee: string;
  /** What it is called on, when that is a name: `Input` in `Input.vector('…')`, `this`. */
  receiver?: string;
  /** True when the callee is declared by the engine. */
  engine: boolean;
  /** A decorator's argument: `@child('…')`. */
  decorator: boolean;
  argIndex: number;
  /** The engine's name kind the parameter is typed with (`clip` for a ClipName), if any. */
  pick?: string;
  /** An element of an array given as the argument: `@onEvent(['lights:Flash', '…'])`. */
  inArray?: boolean;
  /** The literal's content range (inside the quotes) and text so far. */
  start: number;
  end: number;
  text: string;
}

export interface CursorContext {
  /** Inside a method's (or accessor's, constructor's) body; between the members of a class; or neither. */
  where: 'method' | 'class' | 'module';
  /** The class the cursor is in, or else the file's default-exported (or first) class. */
  className?: string;
  /** The name its `extends` clause gives, as written. */
  baseName?: string;
  /** Every member name the class declares or inherits, so a new field's name can avoid them. */
  members: string[];
  /** Where a new field goes: the end of the class's last field, else just inside its opening brace. */
  fieldInsert?: number;
  /** The indentation of the class's members. */
  memberIndent: string;
  /** The engine handlers the class could override and does not yet. */
  overridable: Overridable[];
  string?: StringArgument;
}

/** The deepest node whose span (without leading trivia) holds `offset`, end inclusive. */
function nodeAt(ts: Ts, file: TS.SourceFile, offset: number): TS.Node {
  let found: TS.Node = file;
  const visit = (node: TS.Node): void => {
    if (offset < node.getStart(file) || offset > node.getEnd()) return;
    found = node;
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(file, visit);
  return found;
}

function enclosingClass(ts: Ts, node: TS.Node): TS.ClassLikeDeclaration | undefined {
  for (let n: TS.Node | undefined = node; n; n = n.parent) if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) return n;
  return undefined;
}

function primaryClass(ts: Ts, file: TS.SourceFile): TS.ClassDeclaration | undefined {
  let first: TS.ClassDeclaration | undefined;
  for (const s of file.statements) {
    if (!ts.isClassDeclaration(s)) continue;
    first ??= s;
    const mods = ts.getCombinedModifierFlags(s);
    if ((mods & ts.ModifierFlags.Export) && (mods & ts.ModifierFlags.Default)) return s;
  }
  return first;
}

/** True if `offset` is inside the braces of a function-like member's body. */
function inBody(ts: Ts, file: TS.SourceFile, node: TS.Node, offset: number): boolean {
  for (let n: TS.Node | undefined = node; n; n = n.parent) {
    if (ts.isClassLike(n)) return false;
    if ((ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n)
      || ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.body) {
      const body = n.body;
      if (offset > body.getStart(file) && offset < body.getEnd()) return true;
    }
    if (ts.isPropertyDeclaration(n) && n.initializer && offset >= n.initializer.getStart(file)) return true;
  }
  return false;
}

export function cursorContext(ts: Ts, program: TS.Program, file: TS.SourceFile, offset: number, origins: Origins, handlers: HandlerNames): CursorContext {
  const checker = program.getTypeChecker();
  const node = nodeAt(ts, file, offset);
  const own = enclosingClass(ts, node);
  const cls = own ?? primaryClass(ts, file);
  let where: CursorContext['where'] = 'module';
  if (inBody(ts, file, node, offset)) where = 'method';
  else if (own) {
    const open = own.members.pos;
    const close = own.getEnd() - 1;
    if (offset >= open && offset <= close) where = 'class';
  }

  const ctx: CursorContext = { where, members: [], memberIndent: '  ', overridable: [] };
  if (cls) {
    ctx.className = cls.name?.text;
    const heritage = cls.heritageClauses?.find(h => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    if (heritage) ctx.baseName = heritage.expression.getText(file);
    const type = checker.getTypeAtLocation(cls);
    ctx.members = checker.getPropertiesOfType(type).map(p => p.name);
    const fields = cls.members.filter(m => ts.isPropertyDeclaration(m));
    const last = fields[fields.length - 1];
    if (last) ctx.fieldInsert = last.getEnd();
    else {
      const brace = cls.members.pos;
      ctx.fieldInsert = brace;
    }
    const firstMember = cls.members[0];
    if (firstMember) {
      const lineStart = file.text.lastIndexOf('\n', firstMember.getStart(file) - 1) + 1;
      const indent = /^[ \t]*/.exec(file.text.slice(lineStart))![0];
      if (indent) ctx.memberIndent = indent;
    }
    ctx.overridable = overridables(ts, checker, cls, origins, handlers);
  }
  const str = stringArgument(ts, checker, file, node, offset, origins);
  if (str) ctx.string = str;
  return ctx;
}

/** The engine handlers `cls` inherits and does not declare itself, in the engine's declaration order. */
function overridables(ts: Ts, checker: TS.TypeChecker, cls: TS.ClassLikeDeclaration, origins: Origins, handlers: HandlerNames): Overridable[] {
  const declared = new Set(cls.members.map(m => m.name && ts.isIdentifier(m.name) ? m.name.text : '').filter(Boolean));
  const type = checker.getTypeAtLocation(cls);
  const out: Overridable[] = [];
  for (const prop of checker.getPropertiesOfType(type)) {
    if (!handlers.has(prop.name) || declared.has(prop.name)) continue;
    const decl = prop.declarations?.find(d => origins.isEngineFile(d.getSourceFile().fileName));
    if (!decl || !ts.isMethodDeclaration(decl)) continue;
    const file = decl.getSourceFile();
    const params = decl.parameters.map(p => p.getText(file)).join(', ');
    const args = decl.parameters.map(p => p.name.getText(file)).join(', ');
    const ret = decl.type ? decl.type.getText(file) : 'void';
    const ownerClass = decl.parent && ts.isClassLike(decl.parent) ? decl.parent : undefined;
    const owner = ownerClass?.name ? ownerClass.name.text : '';
    // Overriding a base's declaration, the class implements it: the engine's .d.ts keeps a re-declaration
    // only where the source overrides.
    const ownerType = ownerClass ? checker.getTypeAtLocation(ownerClass) : undefined;
    const callsSuper = !!ownerType && (checker.getBaseTypes(ownerType as TS.InterfaceType) ?? []).some(b => !!b.getProperty(prop.name));
    const types = new Set<string>();
    const collect = (n: TS.Node): void => {
      if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName)) {
        const sym = checker.getSymbolAtLocation(n.typeName);
        const target = sym ? resolved(ts, checker, sym) : undefined;
        if (target?.declarations?.some(d => origins.isEngineFile(d.getSourceFile().fileName))) types.add(n.typeName.text);
      }
      ts.forEachChild(n, collect);
    };
    for (const p of decl.parameters) if (p.type) collect(p.type);
    if (decl.type) collect(decl.type);
    const doc = ts.displayPartsToString(prop.getDocumentationComment(checker)).split(/\n\s*\n/)[0] ?? '';
    out.push({ name: prop.name, params, args, returns: ret === 'void' ? '' : `: ${ret}`, declaredIn: owner, callsSuper, types: [...types], doc });
  }
  return out;
}

/** The name kind a parameter type carries (`string & { __pick?: 'clip' }` is a ClipName), if any. */
function pickOf(ts: Ts, checker: TS.TypeChecker, type: TS.Type | undefined, at: TS.Node): string | undefined {
  if (!type) return undefined;
  const parts: TS.Type[] = type.isUnionOrIntersection() ? (type as TS.UnionOrIntersectionType).types : [type];
  for (const part of parts) {
    const prop = part.getProperty('__pick');
    if (!prop) continue;
    const t = checker.getTypeOfSymbolAtLocation(prop, at);
    const literals: TS.Type[] = t.isUnion() ? t.types : [t];
    for (const l of literals) if (l.isStringLiteral()) return l.value;
  }
  return undefined;
}

function stringArgument(ts: Ts, checker: TS.TypeChecker, file: TS.SourceFile, node: TS.Node, offset: number, origins: Origins): StringArgument | undefined {
  if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node)) return undefined;
  const start = node.getStart(file) + 1;
  // Inside the quotes: an unterminated literal (`foo('ab|`) ends at the line's end, without a closing quote.
  const text = file.text.slice(node.getStart(file), node.getEnd());
  const closed = text.length >= 2 && text[text.length - 1] === text[0];
  const end = closed ? node.getEnd() - 1 : node.getEnd();
  if (offset < start || offset > end) return undefined;
  // A string in an array given as the argument stands for that argument: `@onEvent(['a', 'b'])`, a `ClipName[]`.
  const inArray = !!node.parent && ts.isArrayLiteralExpression(node.parent) && !!node.parent.parent && ts.isCallExpression(node.parent.parent);
  const argNode = inArray ? node.parent : node;
  const call = argNode.parent;
  if (!call || !ts.isCallExpression(call)) return undefined;
  const argIndex = call.arguments.indexOf(argNode as TS.Expression);
  if (argIndex < 0) return undefined;
  const callee = call.expression;
  let nameNode: TS.Identifier | undefined;
  let receiver: string | undefined;
  if (ts.isIdentifier(callee)) nameNode = callee;
  else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) {
    nameNode = callee.name;
    receiver = callee.expression.kind === ts.SyntaxKind.ThisKeyword ? 'this' : ts.isIdentifier(callee.expression) ? callee.expression.text : undefined;
  }
  if (!nameNode) return undefined;
  const raw = checker.getSymbolAtLocation(nameNode);
  const symbol = raw ? resolved(ts, checker, raw) : undefined;
  const engine = !!symbol?.declarations?.some(d => origins.isEngineFile(d.getSourceFile().fileName));
  return {
    callee: nameNode.text,
    receiver,
    engine,
    decorator: ts.isDecorator(call.parent),
    argIndex,
    pick: pickOf(ts, checker, checker.getContextualType(node as TS.Expression), node),
    ...(inArray ? { inArray: true } : {}),
    start,
    end,
    text: file.text.slice(start, end),
  };
}

/* -------------------------------------------------------------------------- */
/* The symbol under the cursor                                                 */
/* -------------------------------------------------------------------------- */

export interface SymbolInfo {
  name: string;
  /** The class or interface (or namespace) that declares it, if any: `Node` for `findNode`. */
  container?: string;
  kind: TokenType | 'other';
  engine: boolean;
  /** Declared by the decorators module (`@child`), whose docs differ from a same-named method's. */
  decorator: boolean;
}

export function symbolAt(ts: Ts, program: TS.Program, file: TS.SourceFile, offset: number, origins: Origins, handlers: HandlerNames): SymbolInfo | null {
  const checker = program.getTypeChecker();
  let node = nodeAt(ts, file, offset);
  // At the end of a name, the deepest node may be its parent: look for an identifier ending here.
  if (!ts.isIdentifier(node)) {
    let hit: TS.Identifier | undefined;
    ts.forEachChild(node, c => { if (!hit && ts.isIdentifier(c) && c.getStart(file) <= offset && offset <= c.getEnd()) hit = c; });
    if (!hit) return null;
    node = hit;
  }
  const id = node as TS.Identifier;
  const raw = checker.getSymbolAtLocation(id);
  if (!raw) return null;
  const symbol = resolved(ts, checker, raw);
  const decl = symbol.valueDeclaration ?? symbol.declarations?.[0];
  const fileName = decl?.getSourceFile().fileName ?? '';
  const engine = origins.isEngineFile(fileName);
  const cls = classifyIdentifier(ts, checker, id, origins, handlers);
  let container: string | undefined;
  for (let p: TS.Node | undefined = decl?.parent; p; p = p.parent) {
    if ((ts.isClassLike(p) || ts.isInterfaceDeclaration(p) || ts.isModuleDeclaration(p)) && p.name && ts.isIdentifier(p.name)) { container = p.name.text; break; }
  }
  return {
    name: symbol.name === 'default' ? id.text : symbol.name,
    container,
    kind: cls?.type ?? 'other',
    engine,
    decorator: /decorators(\.d)?\.ts$/.test(fileName) && !container,
  };
}
