// The engine's optional features, as code: what each one plugs into the core when it is installed. A published
// application's player loads only the features the application was built with (applications/studio/src/player/boot.tsx,
// through src/modules/loaders.ts), each a chunk of its own; the full engine (src/cleo.ts) installs all of them
// (src/modules/all.ts). The catalog of the same features, as data, is src/modules/catalog.ts.
//
// The core never imports a feature module as a value: it asks this registry instead -- for the parser of a node
// type, the factory of a render subsystem or of a scene service. Must stay a LEAF (type imports only), so
// that anything in the core can read it without closing a cycle.
import type { Node } from '../scene/nodes/node';
import type { Scene } from '../scene/scene';
import type { ScenePrecipitation } from '../scene/scenePrecipitation';
import type { RENDER_FACTORY } from '../../graphics/render/featureSubsystems';

interface FactorySignatures {
    precipitation: (scene: Scene) => ScenePrecipitation;
}

type Factory = (...args: any[]) => any;
type FactoryFor<K extends string> = K extends keyof FactorySignatures ? FactorySignatures[K] : Factory;
// Only these existing callers may specify their own return signature. A typed key cannot
// silently select the old overload when a caller supplies the wrong type argument.
type LegacyKey = (typeof RENDER_FACTORY)[keyof typeof RENDER_FACTORY]
    | 'waterSpray' | 'world2D' | 'fogVolume' | 'particleSystem' | 'spriteEffect' | 'skinnedCloth'
    | 'uiFrame' | 'uiHitTest' | 'uiSafeArea' | 'uiTheme' | 'uiReducedMotion' | 'uiRuntime' | 'uiStrings'
    | 'inputLabel' | 'ai.perception' | 'ai.goalBrain' | 'ai.fuzzyBrain';

/** Builds a node of a type under `parent` from its JSON (a node class's static `parse`). */
export type NodeParser = (parent: Node, json: any) => void;

/**
 * What a feature plugs in when it is installed. A feature's per-frame work runs where the scene already calls it
 * (through methods on its nodes, or on a service made by a factory below), so there are no scene passes to register.
 */
export interface FeatureRegistrar {
    /** Parse nodes of `type` with `parse`, after `migrate` (an old save's JSON brought up to date). */
    nodeType(type: string, parse: NodeParser, migrate?: (json: any) => any): void;
    /** Put nodes of `ctor` (and its subclasses) in the scene list of kind `bit` (src/core/scene/sceneKinds.ts). */
    nodeKind(ctor: Function, bit: number): void;
    /** A named factory the core asks for: a render subsystem, a scene service. */
    factory<K extends string>(name: K, make: FactoryFor<NoInfer<K>>): void;
}

/** An optional feature's module: `src/modules/<id>/index.ts`'s default export. */
export interface FeatureModule {
    readonly id: string;
    /** Installed after these (when they are installed at all). */
    readonly dependsOn?: readonly string[];
    /** The names it adds to scripts' `import { ... } from 'cleo'`. */
    readonly api: Readonly<Record<string, unknown>>;
    /** Only declare contributions here. A batch can still fail validation. */
    install(registrar: FeatureRegistrar): void;
    /** Start services after validation. The returned cleanup runs on restriction or shutdown. */
    activate?(): () => void;
}

interface Installed {
    module: FeatureModule;
    nodeTypes: Map<string, { parse: NodeParser; migrate?: (json: any) => any }>;
    nodeKinds: [Function, number][];
    factories: Map<string, Factory>;
}

/** Sort the combined graph so installing an optional peer later also checks for cycles. */
function dependencyOrder(modules: Map<string, FeatureModule>): FeatureModule[] {
    const result: FeatureModule[] = [], path: string[] = [];
    const done = new Set<string>();
    function visit(module: FeatureModule): void {
        if (done.has(module.id)) return;
        const start = path.indexOf(module.id);
        if (start >= 0) throw new Error('Feature dependency cycle: ' + [...path.slice(start), module.id].join(' -> '));
        path.push(module.id);
        for (const id of module.dependsOn ?? []) {
            const peer = modules.get(id);
            if (peer) visit(peer);
        }
        path.pop();
        result.push(module);
        done.add(module.id);
    }
    for (const module of modules.values()) visit(module);
    return result;
}

/** Stage declarations without touching the live registry or activating any services. */
function stage(previous: Map<string, Installed>, batch: readonly FeatureModule[]): Map<string, Installed> {
    const modules = new Map([...previous].map(([id, entry]) => [id, entry.module]));
    for (const module of batch) {
        const other = modules.get(module.id);
        if (other && other !== module) throw new Error('Conflicting feature id: ' + module.id);
        modules.set(module.id, module);
    }
    if (modules.size === previous.size) return previous;

    const result = new Map<string, Installed>();
    const parsers = new Map<string, string>(), factories = new Map<string, string>();
    function reserve(owners: Map<string, string>, kind: string, key: string, id: string): void {
        if (owners.has(key)) throw new Error(`Duplicate ${kind} '${key}' in ${owners.get(key)} and ${id}`);
        owners.set(key, id);
    }
    for (const module of dependencyOrder(modules)) {
        const id = module.id, existing = previous.get(id);
        if (existing) {
            for (const key of existing.nodeTypes.keys()) reserve(parsers, 'parser', key, id);
            for (const key of existing.factories.keys()) reserve(factories, 'factory', key, id);
            result.set(id, existing);
            continue;
        }
        const entry: Installed = { module, nodeTypes: new Map(), nodeKinds: [], factories: new Map() };
        module.install({
            nodeType(type, parse, migrate) {
                reserve(parsers, 'parser', type, id);
                entry.nodeTypes.set(type, { parse, migrate });
            },
            nodeKind(ctor, bit) { entry.nodeKinds.push([ctor, bit]); },
            factory(name, make) {
                reserve(factories, 'factory', name, id);
                entry.factories.set(name, make);
            },
        });
        result.set(id, entry);
    }
    return result;
}

// Only declarations from the full barrel are defaults. Published loaders stage their own
// subset before each boot. The facade routes to that staging set until the engine claims it.
let defaults: readonly Installed[] = [];
let revision = 0;

// Cleanup must not strand the remaining services, including during a failed activation.
function stopService(stop: () => void): void {
    try { stop(); } catch (error) { console.error('Feature cleanup failed', error); }
}

class FeatureSet {
    public owner?: symbol;
    public installed = new Map(defaults.map(entry => [entry.module.id, entry]));
    public allowed: ReadonlySet<string> | null = null;
    public absentNames = new Map<string, string>();
    public readonly listeners = new Set<() => void>();
    public readonly cache = new Map<symbol, unknown>();
    public readonly services = new Map<string, () => void>();
    public version = ++revision;

    public live(id: string): boolean {
        return this.installed.has(id) && (!this.allowed || this.allowed.has(id));
    }

    public change(installed: Map<string, Installed>, allowed: ReadonlySet<string> | null): void {
        const added = new Map<string, () => void>();
        try {
            for (const [id, { module }] of installed) {
                if (module.activate && !this.services.has(id) && (!allowed || allowed.has(id))) {
                    added.set(id, module.activate());
                }
            }
        } catch (error) {
            for (const stop of [...added.values()].reverse()) stopService(stop);
            throw error;
        }
        this.installed = installed;
        this.allowed = allowed;
        for (const [id, stop] of [...this.services].reverse()) {
            if (!this.live(id)) { this.services.delete(id); stopService(stop); }
        }
        for (const [id, stop] of added) this.services.set(id, stop);
    }

    public changed(): void {
        this.cache.clear();
        this.version = ++revision;
        for (const cb of [...this.listeners]) cb();
    }
}

let current = new FeatureSet();

/** @internal The full barrel is imported once, even across sequential engine boots. */
export function installDefaultFeatures(modules: readonly FeatureModule[]): void {
    installFeatures(modules);
    const ids = new Set(modules.map(module => module.id));
    defaults = [...current.installed.values()].filter(e => ids.has(e.module.id));
}

/** @internal Adopt the player's pre-boot declarations, restrictions and early page data. */
export function claimFeatures(): () => void {
    const owned = current, owner = Symbol();
    owned.change(owned.installed, owned.allowed);
    owned.owner = owner;
    return () => {
        if (current !== owned || owned.owner !== owner) return;
        current = new FeatureSet();
        owned.listeners.clear();
        owned.cache.clear();
        for (const stop of [...owned.services.values()].reverse()) stopService(stop);
        owned.services.clear();
    };
}

/** @internal Memoize a derived value only for the current feature configuration. */
export function featureCache<T>(key: symbol, build: () => T): T {
    if (!current.cache.has(key)) current.cache.set(key, build());
    return current.cache.get(key) as T;
}

export function featuresVersion(): number { return current.version; }

export function onFeaturesChanged(cb: () => void): () => void {
    const listeners = current.listeners;
    listeners.add(cb);
    return () => { listeners.delete(cb); };
}

export function installFeature(module: FeatureModule): void {
    installFeatures([module]);
}

/** Validate a whole batch, activate new services, then notify once. */
export function installFeatures(modules: readonly FeatureModule[]): void {
    const next = stage(current.installed, modules);
    if (next === current.installed) return;
    current.change(next, current.allowed);
    current.changed();
}

/**
 * Let lookups see only these features (null: all installed): a published application's set, which Play in window
 * reproduces in the full engine. A feature outside it behaves as if it were not installed.
 */
export function restrictFeatures(ids: Iterable<string> | null): void {
    current.change(current.installed, ids ? new Set(ids) : null);
    current.changed();
}

/** Engine names a published application was built without, each with its feature's label (config.absentApi). */
export function setAbsentFeatureNames(names: Readonly<Record<string, string>> | null): void {
    current.absentNames = new Map(Object.entries(names ?? {}));
    current.changed();
}

/** Whether a feature is installed and allowed. */
export function isFeatureInstalled(id: string): boolean {
    return current.live(id);
}

/** Whether a feature is installed but kept out by {@link restrictFeatures}. */
export function isFeatureRestrictedOut(id: string): boolean {
    return current.installed.has(id) && !current.live(id);
}

function* liveEntries(): Generator<Installed> {
    for (const [id, entry] of current.installed) if (current.live(id)) yield entry;
}

const parserKey = Symbol('node parsers');
function buildParserIndex() {
    const parsers = new Map<string, { parse: NodeParser; migrate?: (json: any) => any }>();
    for (const entry of liveEntries()) {
        for (const [type, parser] of entry.nodeTypes) parsers.set(type, parser);
    }
    return parsers;
}

/** The parser a feature registered for a node type, if a live one did. */
export function featureNodeParser(type: string | undefined): { parse: NodeParser; migrate?: (json: any) => any } | undefined {
    return type ? featureCache(parserKey, buildParserIndex).get(type) : undefined;
}

/** Every live feature's [class, kind bit] pairs. */
export function featureNodeKinds(): [Function, number][] {
    const out: [Function, number][] = [];
    for (const e of liveEntries()) out.push(...e.nodeKinds);
    return out;
}

/** A live feature's factory by name, if one registered it. */
export function featureFactory<K extends string>(name: K): FactoryFor<K> | undefined;
export function featureFactory<T extends Factory>(name: LegacyKey): T | undefined;
export function featureFactory(name: string): Factory | undefined {
    for (const e of liveEntries()) { const f = e.factories.get(name); if (f) return f; }
    return undefined;
}

/** The script names of every live feature. */
export function liveFeatureApis(): Readonly<Record<string, unknown>>[] {
    return [...liveEntries()].map(e => e.module.api);
}

/** The script names a feature adds, whether or not it is live (empty when not installed). */
export function featureApiNames(id: string): string[] {
    const api = current.installed.get(id)?.module.api;
    return api ? Object.keys(api).filter(k => k !== 'default') : [];
}

/** A name a script must not find, with the label of the feature it belongs to. */
export interface UnavailableName {
    readonly label: string;
    /**
     * True when an installed feature's own module exports it (a feature kept out by {@link restrictFeatures}):
     * then it is the feature's for certain, even where the full engine's barrel carries it too. False for a
     * name a published application was only told about (config.absentApi), which never hides one the runtime has.
     */
    readonly owned: boolean;
}

/**
 * Names a script must not find: those of installed features kept out by {@link restrictFeatures}, and those a
 * published application says it was built without.
 */
export function unavailableFeatureNames(labelOf: (id: string) => string): Map<string, UnavailableName> {
    const { installed, allowed, absentNames } = current;
    const out = new Map<string, UnavailableName>();
    for (const [name, label] of absentNames) out.set(name, { label, owned: false });
    if (allowed) for (const [id, e] of installed) if (!allowed.has(id))
        for (const name of Object.keys(e.module.api)) if (name !== 'default') out.set(name, { label: labelOf(id), owned: true });
    return out;
}
