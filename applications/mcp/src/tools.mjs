// @ts-check
// The tool catalog. Schemas and descriptions live HERE, so `tools/list` answers even while no editor is
// connected; every handler relays to Studio (applications/studio/src/features/agentBridge/commands.ts),
// which runs it against the live project. Method names below must match that file's registry.
//
// Written for few round trips: every tool loads up front (the whole catalog is a few thousand tokens, less
// than one tool-search turn costs), a create takes everything a node needs (material included) and a change
// can return a screenshot, so a request like "add a red cube and show me" is one call. The schemas stay
// small, because every tool's schema is in every request; the node-ref grammar and the conventions live
// once, in INSTRUCTIONS. Inputs are strict: a field a tool does not take is an error, never silently dropped.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { BridgeError } from './bridge.mjs';
import { discoveryFilePath } from './discovery.mjs';
import { BATCH_MAX, EngineApi } from './engineApi.mjs';
import { readImport } from './importFiles.mjs';
import { SYSTEMS_DIGEST, answerSystems, systemsHint } from './systems.mjs';
import { ASSET_KINDS, LINK_KINDS, PROJECT_SECTIONS, WRITABLE_KINDS, addTypesBrief } from './catalog.mjs';

/** This checkout's root: applications/mcp/src -> the engine repo. */
const ENGINE_ROOT = process.env.CLEO_ENGINE_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** The engine_api index for an engine checkout, cached in the agent host's data folder. */
export function createEngineApi(/** @type {{ engineRoot?: string, dataDir?: string, log?: (m: string) => void }} */ opts = {}) {
    return new EngineApi({
        engineRoot: opts.engineRoot ?? ENGINE_ROOT,
        cacheDir: path.join(opts.dataDir ?? path.dirname(discoveryFilePath()), 'engine-api'),
        log: opts.log,
    });
}

const vec3 = z.array(z.number()).length(3);
const unit = z.number().min(0).max(1);
const ref = z.string().min(1).describe('Node ref');

/** Text results past this are cut, with a note: under Claude Code's 50,000 characters, past which a result is spilled to a file. */
const MAX_TEXT = 40_000;

/** @param {string} s */
function clip(s) {
    return s.length <= MAX_TEXT ? s : `${s.slice(0, MAX_TEXT)}\n… [cut: ${s.length - MAX_TEXT} more characters; narrow the request]`;
}

/**
 * What Studio returned, as MCP content: `{text?, data?, images?, isError?}`. Data is compact JSON: the
 * model reads it as well as an indented copy, at two thirds of the tokens.
 * @param {any} r
 */
export function toToolResult(r) {
    /** @type {any[]} */
    const content = [];
    if (typeof r?.text === 'string' && r.text) content.push({ type: 'text', text: clip(r.text) });
    if (r?.data !== undefined) content.push({ type: 'text', text: clip(JSON.stringify(r.data)) });
    for (const img of r?.images ?? []) content.push({ type: 'image', data: img.data, mimeType: img.mimeType });
    if (!content.length) content.push({ type: 'text', text: 'OK' });
    return { content, isError: !!r?.isError };
}

/**
 * A script check's type errors about the engine's API, answered with what was probably meant: the closest members of
 * the engine type, or the closest exports of 'cleo', from the engine_api index. So a misremembered call is fixed in
 * the next write, not after a lookup. An error on a script's own class (`this.setPos` in a class extending Node) is
 * looked up on the engine class it extends, read from the sources the call sent (`args`).
 * @param {any} result Studio's answer to script.write @param {EngineApi} engineApi @param {any} [args]
 */
export async function withApiHints(result, engineApi, args = {}) {
    const text = typeof result?.text === 'string' ? result.text : '';
    if (!/TS(2339|2551|2305|2724) /.test(text)) return result;
    try { await engineApi.load(); } catch { return result; }
    /** @type {Set<string>} */
    const hints = new Set();
    // What each class the call wrote extends, followed up to an engine class (a script extending another script).
    /** @type {Map<string, string>} */
    const extendsOf = new Map();
    const sources = [args.source, ...(Array.isArray(args.scripts) ? args.scripts.map((/** @type {any} */ x) => x?.source) : [])];
    for (const src of sources) {
        if (typeof src !== 'string') continue;
        for (const m of src.matchAll(/class\s+([A-Za-z_]\w*)\s+extends\s+([A-Za-z_]\w*)/g)) extendsOf.set(m[1], m[2]);
    }
    const engineType = (/** @type {string} */ type) => {
        let t = type;
        for (let i = 0; i < 6 && extendsOf.has(t); i++) t = /** @type {string} */ (extendsOf.get(t));
        return t;
    };
    for (const m of text.matchAll(/TS(?:2339|2551) error: Property '([^']+)' does not exist on type '([A-Za-z_][\w]*)/g)) {
        const h = engineApi.memberHint(engineType(m[2]), m[1]);
        if (h) hints.add(h);
    }
    for (const m of text.matchAll(/TS(?:2305|2724) error: (?:Module )?'"cleo"' has no exported member (?:named )?'([^']+)'/g)) {
        const h = engineApi.exportHint(m[1]);
        if (h) hints.add(h);
    }
    if (!hints.size) return result;
    return { ...result, text: `${text}\nAPI hints (from the engine's declarations):\n${[...hints].slice(0, 6).map(h => `  ${h}`).join('\n')}` };
}

/** @param {unknown} err */
export function toErrorResult(err) {
    const message = err instanceof BridgeError || err instanceof Error ? err.message : String(err);
    return { content: [{ type: 'text', text: message }], isError: true };
}

const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
/**
 * Loaded with the session instead of found through tool search. On every tool: the whole catalog costs less
 * than the extra turn a deferred tool's first use takes, and an agent at work here uses most of them.
 */
const LOAD = { 'anthropic/alwaysLoad': true };

/** What an asset source offers. */
const sourceKind = z.enum(['model', 'material', 'hdri', 'prefab']);

/** Up to four angles around the framed node, composited into one image. */
const views = z.union([
    z.literal('quad'),
    z.array(z.strictObject({ yaw: z.number(), pitch: z.number().optional() })).min(1).max(4),
]);

/** Which camera a screenshot looks through: Studio's, or the one the application starts with (what the player will see). */
const camera = z.enum(['editor', 'app']).optional();
/** The panes of a split viewport: the editing one, all of them as one image, or each as its own image. */
const pane = z.enum(['editing', 'all', 'each']).optional();

/** What every screenshot option takes. */
const shotFields = {
    focus: z.string().optional(),
    yaw: z.number().optional(),
    pitch: z.number().optional(),
    views: views.optional(),
    camera,
    pane,
    maxSize: z.number().int().optional(),
};

/** A screenshot taken after the change, in the same call; `compare` puts the view before the change beside it. */
const capture = z.union([z.boolean(), z.strictObject({ ...shotFields, compare: z.boolean().optional() })]).optional()
    .describe('Screenshot after: true, or {focus:"$alias"}, views:"quad", camera:"app" (player\'s view), compare:true (before|after).');

/** A running application's screenshot (play_control): `window` takes an application playing in its own window. */
const playCapture = z.union([z.boolean(), z.strictObject({ ...shotFields, window: z.boolean().optional() })]).optional()
    .describe('Screenshot at the end: true, or {focus}, camera:"app", window:true (an application in its own window).');

/** A material as the tools describe it; material_write documents the fields. */
const materialFields = {
    type: z.enum(['pbr', 'cel', 'foliage', 'unlit']).optional(),
    baseColor: vec3.optional(),
    metallic: unit.optional(),
    roughness: unit.optional(),
    emissive: vec3.optional(),
    emissiveIntensity: z.number().min(0).optional(),
    opacity: unit.optional(),
    transparent: z.boolean().optional(),
    textures: z.record(z.string(), z.string().nullable()).optional(),
    props: z.record(z.string(), z.any()).optional(),
};

/** Asset kinds workspace openAsset opens, and asset_list lists. */
const assetKind = z.enum(/** @type {[string, ...string[]]} */ (ASSET_KINDS));
/** Where a created asset is filed in the Assets explorer: a feature's folder, never the root. */
const folder = z.string().optional().describe('Assets folder for what this makes, e.g. "/Characters/Player/Scripts" (default: its kind\'s folder, never the root).');

/**
 * @typedef {{ name: string, config: { title: string, description: string, inputSchema: Record<string, any>,
 *   annotations: Record<string, boolean>, _meta?: Record<string, unknown> }, handler: (args: any, ctx?: any) => Promise<any> }} ToolDef
 */

/** Anything that can run a Studio command: the Studio bridge itself, or a peer of the host that owns it. */
/** @typedef {{ call(method: string, params: unknown, opts?: { timeoutMs?: number, signal?: AbortSignal, onProgress?: (p: import('./bridge.mjs').CallProgress) => void }): Promise<any> }} Caller */

/**
 * Studio's progress on a call, as the MCP client asked for it: `notifications/progress` under the request's
 * progressToken, so a client that waits for a tool by its progress (and shows it) keeps waiting while a download
 * moves. Nothing without a token, which is the client saying it does not want them. Progress must only grow, so it
 * is a count of the reports; what Studio counted (bytes...) goes in the message.
 * @param {any} ctx the handler's request context
 * @returns {((p: import('./bridge.mjs').CallProgress) => void) | undefined}
 */
export function progressNotifier(ctx) {
    const token = ctx?.mcpReq?._meta?.progressToken;
    const notify = ctx?.mcpReq?.notify;
    if ((typeof token !== 'string' && typeof token !== 'number') || typeof notify !== 'function') return undefined;
    let n = 0;
    return p => {
        const counted = p.progress !== undefined && p.total ? ` (${Math.round(100 * Math.min(1, p.progress / p.total))}%)` : '';
        const message = p.message ? `${p.message}${counted}` : undefined;
        void Promise.resolve(notify({ method: 'notifications/progress', params: { progressToken: token, progress: ++n, ...(message ? { message } : {}) } }))
            .catch(() => { /* a client that left: the call's own end says so */ });
    };
}

/**
 * Register every tool on an MCP server (the stdio server Claude Code launches). The input shapes are wrapped
 * in a STRICT `z.object` here (MCP SDK v2's form): the SDK hands a handler the parsed arguments, and a plain
 * object would drop a misspelt or retired field without a word, so the agent never learns its edit missed.
 * The handler gets the request context too: its abort signal cancels the editor-side work.
 * @param {import('@modelcontextprotocol/server').McpServer} server @param {Caller} bridge
 * @param {{ engineApi?: EngineApi }} [opts]
 */
export function registerTools(server, bridge, opts = {}) {
    for (const d of toolDefinitions(bridge, opts)) {
        server.registerTool(d.name, { ...d.config, inputSchema: z.strictObject(d.config.inputSchema) },
            (/** @type {any} */ args, /** @type {any} */ ctx) => d.handler(args, ctx));
    }
}

/** Extra time a call needs when it also captures (frames settle) or stops the application afterwards. */
const extraMs = (/** @type {any} */ a) => (a?.capture ? (a.capture?.views ? 20_000 : 10_000) : 0) + (a?.stopAfter ? 20_000 : 0);

/** How long a play run lasts: runSeconds, or until the last input has been let go. */
export function runLengthSeconds(/** @type {any} */ a) {
    let end = a?.runSeconds ?? 1.5;
    for (const e of a?.input ?? []) end = Math.max(end, (e.at ?? 0) + (e.hold ?? 0.1) + 0.3);
    return end;
}

/**
 * The tool catalog as plain definitions (tests read them without a server). Each handler relays to
 * Studio and maps the answer to MCP content, except engine_api, which answers in-process (no editor needed).
 * @param {Caller} bridge
 * @param {{ engineApi?: EngineApi }} [opts]
 * @returns {ToolDef[]}
 */
export function toolDefinitions(bridge, opts = {}) {
    /** @type {ToolDef[]} */
    const defs = [];
    // Built lazily: nothing is read until the first lookup (or index.mjs's warm-up).
    const engineApi = opts.engineApi ?? createEngineApi();
    /**
     * A tool answered here, without Studio.
     * @param {string} name @param {any} config @param {(args: any) => Promise<any>} fn
     */
    const local = (name, config, fn) => defs.push({ name, config: { ...config, _meta: LOAD }, handler: async (/** @type {any} */ args) => {
        try { return toToolResult(await fn(args ?? {})); } catch (err) { return toErrorResult(err); }
    } });
    /**
     * @param {string} name @param {string} method @param {any} config
     * @param {{ timeoutMs?: number | ((args: any) => number), prepare?: (args: any) => Promise<any>,
     *   after?: (result: any, args: any) => Promise<any> }} [opts]
     */
    const relay = (name, method, config, opts = {}) => defs.push({ name, config: { _meta: LOAD, ...config }, handler: async (/** @type {any} */ args, /** @type {any} */ ctx) => {
        try {
            const timeoutMs = typeof opts.timeoutMs === 'function' ? opts.timeoutMs(args) : opts.timeoutMs;
            // What Studio cannot do itself (read this machine's files, fetch a URL) is done here first.
            const params = opts.prepare ? await opts.prepare(args ?? {}) : args ?? {};
            const onProgress = progressNotifier(ctx);
            const result = await bridge.call(method, params, { timeoutMs, signal: ctx?.mcpReq?.signal, ...(onProgress ? { onProgress } : {}) });
            // What this side knows better than Studio (the engine API index) is added to the answer here.
            return toToolResult(opts.after ? await opts.after(result, args ?? {}) : result);
        } catch (err) {
            return toErrorResult(err);
        }
    } });

    // First in the list, and a tool of its own: an agent reads the tools' names before anything else.
    local('engine_systems', {
        title: 'What the engine already has',
        description: 'Before any script: the engine systems that do what a request needs (AI brains, particles, camera rigs and shake, physics, '
            + 'animators, sequences, UI, audio, saves, weather, 2D, live data...), each with the calls that make it and what is left '
            + 'for a script. need: each part of the request in a few words: ["cpu opponent","sparks on a goal","camera shake"]; '
            + 'system: one by id; nothing: them all.',
        inputSchema: {
            need: z.array(z.string().min(1)).min(1).max(12).optional(),
            system: z.string().optional(),
        },
        annotations: READ,
    }, async args => answerSystems(args));

    // The first status of a session carries the systems map: it is the first call agents make, and the one text
    // all of them read. Later ones say only where it is.
    let mapGiven = false;
    relay('editor_status', 'status', {
        title: 'Studio status',
        description: 'Whether a Cleo Studio is connected and what it has open: the project, its scenes (open, main), the active '
            + 'tab and editor mode, the scene\'s dimension (2D/3D), play state (and an application running in its own window), the '
            + 'viewport\'s panes, unsaved changes, the selected node, the renderer. '
            + 'brief: the whole project in one answer, before '
            + 'exploring: scenes, scripts (base, fields, handlers, actions, users), templates, input actions, layers, autoloads.',
        inputSchema: {
            brief: z.boolean().optional(),
        },
        annotations: READ,
    }, {
        timeoutMs: a => (a?.brief ? 30000 : 10000),
        after: async result => {
            const systems = mapGiven ? 'Engine systems: engine_systems {"need":["..."]} before a script.' : SYSTEMS_DIGEST;
            mapGiven = true;
            return { ...result, text: [result?.text, systems].filter(Boolean).join('\n\n') };
        },
    });

    relay('scene_tree', 'scene.tree', {
        title: 'Scene tree',
        description: 'The open scene (during Play, the running application) as an outline: one line per node with its name, [type] and '
            + 'flags (script=, mass=/static, material=, tileset=, hidden, template=, model=); indentation is nesting. The header '
            + 'names the selection, the dimension and unsaved state. `root`/`depth` zoom into a subtree; `type`/`name` search '
            + 'the whole scene and return full paths; `with` adds world position or size to each line.',
        inputSchema: {
            root: ref.optional().describe('Subtree to outline (default: the scene root).'),
            depth: z.number().int().min(1).max(32).optional().describe('Levels below root to show (default 4).'),
            type: z.string().optional().describe('Only nodes of this type (e.g. "model", "light", "camera").'),
            name: z.string().optional().describe('Only names containing this (case-insensitive).'),
            with: z.array(z.enum(['pos', 'size', 'id'])).optional().describe('Per line: world position, world bounds size, id.'),
            limit: z.number().int().min(10).max(2000).optional().describe('Maximum lines (default 300).'),
        },
        annotations: READ,
    });

    relay('node_get', 'node.get', {
        title: 'Get node',
        description: 'One node or several: path, id, type, transform (metres, Euler degrees), world position and world bounds '
            + '(center, size, min, max, children included), children, script and its field values, shapes, variables, '
            + 'material (type, properties, textures), linked assets, sprite clips, and `props`: its settable properties and '
            + 'values, by the names scene_edit `props` takes (dotted paths reach into objects, e.g. "light.intensity"), '
            + 'and `inspector`: its inspector rows by the same keys, each with its label, type (Color, Vec3, '
            + 'Material, a node class, ...) and value. '
            + '`fields` picks parts (cheaper for many nodes); `json: true` adds the serialized node.',
        inputSchema: {
            node: ref.optional(),
            nodes: z.array(ref).min(1).max(50).optional().describe('Several at once, instead of node.'),
            fields: z.array(z.enum(['transform', 'bounds', 'children', 'script', 'material', 'shapes', 'variables', 'props', 'inspector', 'assets']))
                .optional().describe('Only these parts (default all).'),
            json: z.boolean().optional(),
        },
        annotations: READ,
    });

    const op = z.looseObject({
        op: z.enum(['create', 'update', 'delete', 'move', 'attachScript', 'detachScript', 'select', 'makeTemplate', 'unpack', 'revertOverrides', 'makeVariant']),
        node: z.string().nullable().optional().describe('Target of every op but create (select null clears).'),
        type: z.string().optional().describe(`create, by category: ${addTypesBrief()}`),
        template: z.string().optional().describe('create: a template (prefab) by name instead.'),
        model: z.string().optional().describe('create: an imported model by name instead.'),
        as: z.string().optional().describe('create: "$alias" for later ops and capture.focus.'),
        at: z.array(vec3).max(200).optional().describe('create: one copy per position (named "<name> N", aliased "$<as>N"); use a template.'),
        parent: z.string().optional().describe('create/move (default: scene root).'),
        index: z.number().int().optional().describe('move: position among siblings.'),
        script: z.string().optional().describe('create/attachScript: script asset name.'),
        name: z.string().optional().describe('Also makeTemplate/makeVariant: the new template\'s name.'),
        folder: z.string().optional().describe('makeTemplate/makeVariant: where the template is filed.'),
        position: vec3.optional().describe('Local metres (2D: units).'),
        rotation: vec3.optional().describe('Local Euler DEGREES.'),
        scale: vec3.optional(),
        visible: z.boolean().optional(),
        preset: z.string().optional().describe('A ready setup by id, before props (node_get lists a node\'s): cameraRig, character, controller, lights, weather, wind, water...'),
        props: z.record(z.string(), z.any()).optional().describe('By node_get `props` names, e.g. {"light.intensity": 800, "groups": ["player"]}; an `inspector` row keeps the inspector clamps. Asset rows take a name or id, node rows a node ref.'),
        scriptFields: z.record(z.string(), z.any()).optional().describe('The attached script\'s public fields: asset fields take a name or id, node fields (Node, LightNode, ...) a node ref, a Color [r, g, b] (0..1).'),
        material: z.union([z.string(), z.strictObject({ name: z.string().optional(), ...materialFields })]).optional()
            .describe('Asset name, or a spec as material_write takes (linear RGB) making one named after the node.'),
        shapes: z.union([z.literal('fit'), z.array(z.record(z.string(), z.any()))]).optional().describe('collider/trigger: '
            + '[{type: box|sphere|capsule|cylinder|plane, width/height/depth or radius/height, offset}], or "fit" (boxes the meshes '
            + 'under it). Collider props: mass (0 = static), friction, layer, mask. 2D: props size/offset.'),
        assets: z.partialRecord(z.enum(/** @type {[string, ...string[]]} */ (LINK_KINDS)), z.string().nullable()).optional()
            .describe('Link by name (null unlinks): a sprite tileset, an animated sprite spriteAnim, a controller aiBrain, a collider surface, an instancedModel model, a start point playerTemplate, a Face node face, a Sprite Effect spriteEffect; any node sequence, particleSystem, music, dialogue.'),
        layers: z.array(z.record(z.string(), z.any())).optional().describe('tilemap: [{layer: id or name, lit, collision, '
            + 'visible, opacity, ySorted, locked, order, zOffset, parallax, tileset, name}], {add: name, ...}, {layer, remove: true}.'),
        replace: z.boolean().optional().describe('makeTemplate: replace the node with an instance of it (default true).'),
        field: z.string().optional().describe('revertOverrides: one script field or "name" (default all).'),
    });

    relay('scene_edit', 'scene.edit', {
        title: 'Edit scene',
        description: 'Change the open scene (or the template/model tab): ops applied in order as ONE undo step; if one fails, '
            + 'nothing changes. Ops: create (a catalog type, template or model, plus every field update takes: '
            + 'material, shapes, script, scriptFields, props, assets), update, delete, move, attachScript, detachScript, select; '
            + 'templates: makeTemplate (a node becomes a new template; later creates in the call can place it), unpack (an '
            + 'instance becomes plain nodes), revertOverrides, makeVariant. Node refs: "/A/B" path, "#id", unique name, '
            + '"$alias" from an earlier create, "@selected". A placed template instance is read-only: edit the template (workspace '
            + 'openAsset), then scene_save. Batch a whole build in one call and add `capture`: '
            + '{"ops":[{"op":"create","type":"collider","as":"$b","position":[0,2,0],"props":{"mass":1}},{"op":"create",'
            + '"type":"cube","parent":"$b","material":{"baseColor":[0.8,0.1,0.1]}},{"op":"update","node":"$b","shapes":"fit"}],'
            + '"capture":{"focus":"$b"}}. Answers with paths, ids and Effects. Refused in Play.',
        inputSchema: {
            ops: z.array(op).min(1).max(500),
            label: z.string().optional().describe('Undo label.'),
            folder: z.string().optional().describe('Where the templates and inline materials this call makes are filed.'),
            atomic: z.boolean().optional().describe('false: on a failure, keep the ops before it.'),
            capture,
        },
        annotations: WRITE,
    }, { timeoutMs: a => 60000 + extraMs(a) });

    relay('script_write', 'script.write', {
        title: 'Write script',
        description: 'For the rules no engine system has (engine_systems first). Create or replace a script asset (by name) with TypeScript, '
            + 'or patch it with `edits`, file it, attach it, '
            + 'and check it: the runtime compile and Studio\'s type-check against the engine API and the other scripts. Returns '
            + 'diagnostics (line:col message), the public fields and its import path. A script with errors is still saved: fix it '
            + 'and call again. The class extends the type of the node it attaches to (Node attaches anywhere), or another script\'s '
            + 'class (import it by its path). `scripts` writes several in one call and undo step (a base class before what extends '
            + 'it). Updating a script re-seeds every node using it.',
        inputSchema: {
            name: z.string().min(1).optional().describe('Script asset name.'),
            source: z.string().min(1).optional().describe('The whole source.'),
            edits: z.array(z.strictObject({ old: z.string().min(1), new: z.string() })).min(1).max(50).optional()
                .describe('Instead of source: exact replacements in the saved source, each `old` found exactly once.'),
            attach: z.array(ref).optional().describe('Nodes to attach it to (replacing their script), e.g. ["@selected"].'),
            folder,
            scripts: z.array(z.strictObject({
                name: z.string().min(1), source: z.string().min(1).optional(),
                edits: z.array(z.strictObject({ old: z.string().min(1), new: z.string() })).min(1).max(50).optional(),
                attach: z.array(ref).optional(), folder: z.string().optional(),
            })).min(1).max(30).optional().describe('Several scripts at once, instead of name/source (folder: the default for them).'),
            check: z.boolean().optional().describe('Run the type-check (default true).'),
        },
        annotations: WRITE,
    }, { timeoutMs: 90000, after: (result, args) => withApiHints(result, engineApi, args) });

    local('engine_api', {
        title: 'Engine API and docs',
        description: 'The Cleo scripting API (what \'cleo\' gives a script, from the engine\'s declarations), the documentation and '
            + 'the example scripts, in small answers. One of: query: words -> classes, members, doc '
            + 'sections, examples. docs: words -> the documentation alone (scripting guide, cookbook, Studio manual, reference), '
            + 'passages that match and the best section whole; area: "studio", "scripting", "reference"... symbol: "Animator" '
            + '(members) or "Animator.playAction" (signature, doc); symbols: several. doc: a section '
            + '("scripting/cookbook.md#health-and-damage") or a file\'s sections; sections: several. example: words or a path.',
        inputSchema: {
            query: z.string().optional(),
            docs: z.string().optional(),
            area: z.string().optional(),
            symbol: z.string().optional(),
            symbols: z.array(z.string()).min(1).max(BATCH_MAX).optional(),
            doc: z.string().optional(),
            sections: z.array(z.string()).min(1).max(BATCH_MAX).optional(),
            example: z.string().optional(),
            limit: z.number().int().min(1).max(40).optional().describe('query: most symbols (default 12); docs: most sections (default 8).'),
        },
        annotations: READ,
    }, async args => {
        const answer = await engineApi.answer(args);
        // Words that name a system: said before the API's own hits, which are the parts to build another one from.
        const hint = systemsHint(String(args.query ?? args.docs ?? args.example ?? ''));
        return hint ? { ...answer, text: `${hint}\n\n${answer.text}` } : answer;
    });

    relay('asset_read', 'asset.read', {
        title: 'Read asset',
        description: 'An asset\'s content: a script\'s source, fields, import path and users; a material\'s properties; an asset of '
            + 'a kind asset_write makes as the JSON it takes; other kinds as JSON. No name: that kind\'s assets. example:true: a '
            + 'new one\'s data, the shape to write.',
        inputSchema: {
            kind: assetKind,
            name: z.string().optional(),
            example: z.boolean().optional(),
        },
        annotations: READ,
    });

    relay('asset_write', 'asset.write', {
        title: 'Write asset',
        description: 'Make or change a data asset by kind and name, checked by the engine\'s parser, filed in `folder`, saved '
            + 'into every node linking it, and linked to nodes (`assignTo`): one undo step. data replaces the content; set patches '
            + 'paths ({"tempo":140, "sections.0.bars":16, "eventTracks.-":{...}}; null deletes). An unknown field is an error. '
            + 'preset starts from a ready one (particleSystem: sparks, fire, smoke, magic, fountain, rain, snow). asset_read '
            + '{kind, example:true} shows the shape. Textures, sounds: settings only '
            + '(asset_import brings them). An animator state plays a blend space by name: {fieldId, fieldInputs:{x:"speed"}}.',
        inputSchema: {
            kind: z.enum(/** @type {[string, ...string[]]} */ (WRITABLE_KINDS)),
            name: z.string().min(1),
            data: z.any().optional(),
            preset: z.string().optional(),
            set: z.record(z.string(), z.any()).optional(),
            rename: z.string().optional(),
            folder,
            assignTo: z.array(ref).optional().describe('Nodes that link it (a Controller a brain, a Particle System node an effect...).'),
            capture,
        },
        annotations: WRITE,
    }, { timeoutMs: a => 30000 + extraMs(a) });

    relay('material_write', 'material.write', {
        title: 'Write material',
        description: 'Create or update a material asset by name and optionally link it to nodes. type: pbr (default), cel (toon '
            + 'bands), foliage (PBR that sways in the wind), unlit; an existing material keeps its type unless one is given. '
            + 'Colours are linear RGB 0..1; opacity below 1 needs transparent: true. textures: slot -> texture asset name (null '
            + 'clears): pbr baseColor, normal, metallicRoughness, metallic, roughness, occlusion, emissive, displacement, mask; '
            + 'cel base, ramp, emissive, normal. props: any other property by name. type custom: shader {source: GLSL vec4 fragment(), '
            + 'uniforms [{name, type, value}] read as u_<name>, mode}, compiled, errors by line (asset_read {kind:"material", '
            + 'example:true}); props and textures set its uniforms; a screen shader is assigned to a camera. Answers with every property and its value. '
            + 'Updating a material re-applies it everywhere it is used.',
        inputSchema: {
            name: z.string().min(1),
            ...materialFields,
            type: z.enum(['pbr', 'cel', 'foliage', 'unlit', 'custom']).optional(),
            shader: z.strictObject({
                source: z.string().optional(),
                uniforms: z.array(z.strictObject({ name: z.string(), type: z.string().optional(), value: z.any().optional() })).optional(),
                mode: z.enum(['forward', 'deferred', 'screen']).optional(),
                base: z.enum(['basic', 'blinn_phong', 'pbr']).nullable().optional(),
                effect: z.string().optional().describe('A ready-made screen effect, e.g. crt (engine_systems world2d lists them).'),
                resolution: z.enum(['art', 'screen']).optional().describe('For a Camera 2D.'),
            }).optional(),
            instanceOf: z.string().optional().describe('Make (or update) an instance of this material: only what changes is kept, so the parent\'s later changes reach it.'),
            folder,
            assignTo: z.array(ref).optional(),
            capture,
        },
        annotations: WRITE,
    }, { timeoutMs: a => 30000 + extraMs(a) });

    relay('project', 'project', {
        title: 'Project settings',
        description: 'The project\'s settings by section, read or changed as data, each change one undo step. input: actions '
            + '[{name, kind?: button|axis|vector, map?, bind: ["key:Space","pad:a","mouse:left","wasd","stick:left","key:KeyQ>negative"], '
            + 'remove?}]. layers: 16 names (set {"4":"Enemies"}; the first 4 are fixed). physics, audio, render (the open scene\'s: '
            + 'exposure, tone mapping, bloom...), uiTheme, strings, autoloads (template names), twoD, splash, identity, data (live sources), saves, renderLayers, netsync, features, embed, publish '
            + '(reading it runs the publish checks; build opens the Publish window for the user to accept: only when asked). No '
            + 'section: the list; a section alone: its data; set patches paths, data replaces it; a field it lacks is named.',
        inputSchema: {
            section: z.enum(/** @type {[string, ...string[]]} */ (PROJECT_SECTIONS)).optional(),
            data: z.any().optional(),
            set: z.record(z.string(), z.any()).optional(),
            actions: z.array(z.strictObject({
                name: z.string().min(1), map: z.string().optional(), kind: z.enum(['button', 'axis', 'vector']).optional(),
                bind: z.array(z.string()).max(16).optional(), remove: z.boolean().optional(),
            })).min(1).max(40).optional(),
            build: z.enum(['web', 'desktop', 'installer']).optional(),
        },
        annotations: WRITE,
    }, { timeoutMs: 30_000 });

    relay('world_edit', 'world.edit', {
        title: 'Paint and bake the world',
        description: 'Tilemaps, landscapes and bakes, one undo step. tiles (a tilemap node): rows+legend draw it, one string '
            + 'per row going DOWN from origin [col,row]: {"rows":["####","#..#"],"legend":{"#":3,".":null}}; a legend or cell value '
            + 'is a tile index, a terrain name of the layer\'s tileset (autotiled) or null (erase); also cells [[c,r,tile]] and '
            + 'fill [{rect:[c0,r0,c1,r1],tile}]; layer: name (default the first). terrain (a landscape): sculpt [{tool: raise|lower|'
            + 'smooth|flatten|setHeight|ramp|noise|terrace|erode|hydro, at:[x,z], radius, amount?, target? (flatten/setHeight), '
            + 'times?}], paint [{layer, at, radius, amount?, target?}], foliage [{at, radius, erase?}] (grows what the materials '
            + 'there allow). bake: navmesh (a Nav Mesh node, 2D or 3D), probes (light probes at or under node), gi (a GI Volume\'s '
            + 'capture, saved), water (a Water node\'s flow, minutes).',
        inputSchema: {
            node: ref,
            // Shapes in the description; Studio checks every field (worldEdit.ts, tilePlan.ts) and names what is wrong.
            tiles: z.record(z.string(), z.any()).optional(),
            terrain: z.record(z.string(), z.any()).optional(),
            bake: z.enum(['navmesh', 'probes', 'gi', 'water']).optional(),
            label: z.string().optional(),
            capture,
        },
        annotations: WRITE,
    }, { timeoutMs: a => (a?.bake === 'gi' ? 150_000 : a?.bake === 'water' ? 600_000 : 60_000) + extraMs(a) });

    relay('asset_import', 'asset.import', {
        title: 'Import assets',
        description: 'Bring content into the project, filed in `folder`: images as textures (pixelArt: crisp filtering); '
            + 'audio as audio.as says (Studio\'s import window asks): effect (loop, slices), ui, music (a stem of new music at tempo, '
            + 'or of `music` by name; several files: one music), voice (a line of new or named `dialogue`, `text` its caption); '
            + 'a model (.glb .gltf .fbx .obj; its folder as path brings its .bin and textures) as a model and its materials, no '
            + 'review window (normalize: metres, default 2; false keeps its size); a scan (.ply .las .laz .splat .spz) as a point '
            + 'cloud or splats (`scan`); volume scans (.nii .nrrd, DICOM folders) per `volume`; a video (.mp4 .m4v .mov .mkv, a .webm '
            + 'with a picture) as it is, a .vtt or .srt of its name its captions. From path (a file or folder here), url, or '
            + 'base64 {name, data}. source {from, id, kind}: download an asset_search result and import it, under the source\'s own '
            + 'folder as Studio\'s downloads are (`folder` is for files; asset_files move takes it into the game; a source\'s model '
            + 'normalizes to 2 m unless normalize says; sky: an hdri becomes the scene\'s sky; a prefab installs with its kits, and '
            + 'place puts its entry (or `entry`) in the scene at `at`, "replace" re-pointing the Start Point; restricted: a '
            + 'non-commercial, no-derivatives or editorial licence, only when the user asked). Not an undo step: asset_files delete removes an import.',
        inputSchema: {
            path: z.string().optional(),
            url: z.string().optional(),
            base64: z.strictObject({ name: z.string().min(1), data: z.string().min(1) }).optional(),
            source: z.strictObject({
                from: z.string(), id: z.string(), kind: sourceKind.optional(), variant: z.string().optional(),
                restricted: z.boolean().optional(), sky: z.boolean().optional(), entry: z.string().optional(),
                place: z.union([z.boolean(), z.literal('replace')]).optional(), at: vec3.optional(),
            }).optional(),
            folder,
            name: z.string().optional().describe('A single model\'s or video\'s name.'),
            normalize: z.union([z.literal(false), z.number().positive()]).optional(),
            pixelArt: z.boolean().optional(),
            separate: z.boolean().optional().describe('A model file\'s parts as one model each.'),
            merge: z.boolean().optional().describe('A model file\'s meshes as one mesh (one node, one animator).'),
            scan: z.strictObject({
                as: z.enum(['pointCloud', 'splats']).optional(), up: z.enum(['z', 'y', '-y']).optional(), units: z.string().optional(),
                maxPoints: z.number().optional(),
            }).optional(),
            volume: z.strictObject({
                precision: z.union([z.literal(16), z.literal(8)]).optional(), shrink: z.number().int().min(1).max(16).optional(),
                labels: z.boolean().optional(),
            }).optional(),
            audio: z.strictObject({
                as: z.enum(['effect', 'ui', 'music', 'voice']), loop: z.boolean().optional(), slices: z.boolean().optional(),
                music: z.string().optional(), tempo: z.number().optional(), dialogue: z.string().optional(), text: z.string().optional(),
            }).optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    }, {
        timeoutMs: 180_000,
        prepare: async (/** @type {any} */ a) => {
            if (a.source) return a;
            const { path: p, url, base64, ...rest } = a;
            return { ...rest, files: await readImport({ path: p, url, base64 }) };
        },
    });

    relay('asset_search', 'asset.search', {
        title: 'Search asset sources',
        description: 'Find models, materials, HDRI skies and prefabs (ready players, game modes and kits to build on, with '
            + 'what they place, their controls and docs) in the asset-source addons the project has on, for what the project lacks (asset_list first). No arguments: the sources, their kinds and sign-in. query (+ kind) '
            + 'searches every source with that kind at once, or from: one; offset pages. Lists only licences a game may be '
            + 'sold with (restricted: true adds the rest, only when the user asked). thumbnails: previews, to judge a look. '
            + 'asset_import source {from, id, kind} brings one in.',
        inputSchema: {
            query: z.string().optional(),
            kind: sourceKind.optional(),
            from: z.string().optional(),
            offset: z.number().int().nonnegative().optional(),
            restricted: z.boolean().optional(),
            thumbnails: z.boolean().optional(),
        },
        annotations: { ...READ, openWorldHint: true },
    }, { timeoutMs: 45_000 });

    relay('asset_list', 'asset.list', {
        title: 'List assets',
        description: 'The project\'s asset libraries by name: templates (prefabs), models, materials, landscape materials, scripts, '
            + 'animations, animation fields, animation controllers, rigs, AI brains, particle systems, sequences, sound surfaces, music, dialogue, sounds, '
            + 'textures, tilesets, sprite animations (spriteAnim), faces. Filter by kind and/or name. tree: the Assets explorer\'s folders and files as paths instead.',
        inputSchema: {
            kind: assetKind.optional(),
            query: z.string().optional().describe('Only names containing this text (case-insensitive).'),
            ids: z.boolean().optional().describe('Add each asset\'s id.'),
            tree: z.boolean().optional(),
            folder: z.string().optional().describe('With tree: only under this folder.'),
        },
        annotations: READ,
    });

    relay('asset_files', 'asset.files', {
        title: 'Organise assets',
        description: 'Change the Assets explorer as its own actions do. move: moves [{from, to}], `to` a folder ("/Props/") '
            + 'or a new path (a new name renames; the extension stays; a template\'s root and scripts importing a moved script '
            + 'follow). newFolder: path. delete: paths; one still used needs inUse:true. /Poly Haven (downloads) and /Creator '
            + '(Cleo Creator\'s) are roots of their own: their assets can be moved out into the game\'s folders, nothing goes '
            + 'into them, and Creator assets are never renamed or deleted here. move and newFolder are an undo step; delete is '
            + 'not undoable.',
        inputSchema: {
            action: z.enum(['move', 'newFolder', 'delete']),
            moves: z.array(z.strictObject({ from: z.string(), to: z.string() })).max(200).optional(),
            path: z.string().optional(),
            paths: z.array(z.string()).max(200).optional(),
            inUse: z.boolean().optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    }, { timeoutMs: 60_000 });

    relay('view_capture', 'view.capture', {
        title: 'Capture viewport',
        description: 'A screenshot of the Studio viewport as rendered (during Play: the application view, its UI included). A split viewport gives its '
            + 'editing pane (pane:"all": every pane in one image, "each": one image each). camera:"app": through the camera the '
            + 'game starts with, what the player will see. window: an application playing in its own window. focus frames a node first '
            + '(moves the EDITOR camera; an orthographic pane keeps its axis), views from up to four angles. Changing tools take '
            + '`capture` too, which saves this call.',
        inputSchema: {
            focus: ref.optional().describe('Frame this node first.'),
            yaw: z.number().optional().describe('Orbit angle in degrees around it (0 = looking along +Z, default 35).'),
            pitch: z.number().optional().describe('Degrees above the horizon (default 25).'),
            views: views.optional().describe('With focus: "quad" (four sides) or [{yaw, pitch}] x4, in one 2x2 image.'),
            camera,
            pane,
            window: z.boolean().optional(),
            maxSize: z.number().int().min(128).max(2048).optional().describe('Longest side in pixels (default 1024).'),
            format: z.enum(['jpeg', 'png']).optional(),
        },
        annotations: READ,
    }, { timeoutMs: a => (a?.views ? 40000 : 20000) });

    relay('logs_read', 'logs.read', {
        title: 'Read logs',
        description: 'The Studio console: script errors, Logger output, warnings. Pass the `cursor` from a previous call (or from '
            + 'play_control) to get only what arrived since. Repeated lines are collapsed. Script errors carry the scope "Script".',
        inputSchema: {
            since: z.number().int().optional().describe('Cursor from an earlier call: only newer entries.'),
            level: z.enum(['all', 'warn', 'error']).optional().describe('Minimum level (default all).'),
            scope: z.string().optional().describe('Only this scope (e.g. "Script", "Studio", "Runtime").'),
            limit: z.number().int().min(1).max(500).optional().describe('Most recent N (default 60).'),
        },
        annotations: READ,
    });

    const inputEvent = z.strictObject({
        at: z.number().min(0).max(60).describe('Seconds into this run.'),
        key: z.string().optional().describe('KeyboardEvent.code: "KeyW", "Space", "ShiftLeft", "ArrowUp"...'),
        action: z.string().optional().describe('A project input action ("Jump"): its first key or mouse binding.'),
        mouse: z.enum(['left', 'right', 'middle']).optional(),
        hold: z.number().min(0).max(60).optional().describe('Seconds held (default 0.1).'),
        move: z.array(z.number()).length(2).optional().describe('Mouse movement [dx, dy] in pixels, spread over hold.'),
        wheel: z.number().optional(),
        cursor: z.array(z.number()).length(2).optional().describe('The cursor to [x, y] canvas pixels (Y down) at `at`, before any press: with mouse, a click there.'),
        to: z.array(z.number()).length(2).optional().describe('From `cursor` (or `touch`) to [x, y] over hold: a drag, a swipe.'),
        pad: z.string().optional().describe('A gamepad button held: "a", "b", "start", "dpadUp", "leftTrigger"...'),
        stick: z.enum(['left', 'right']).optional().describe('A gamepad stick pushed to axis [x, y] (-1..1, y up) for hold.'),
        axis: z.array(z.number()).length(2).optional(),
        player: z.number().int().min(0).max(3).optional().describe('Whose pad (default 0).'),
        touch: z.array(z.number()).length(2).optional().describe('A finger at [x, y] canvas pixels for hold: a tap.'),
    });

    relay('play_control', 'play.control', {
        title: 'Play / stop',
        description: 'Run the application in Studio to test it (whatever the Play target; a game in its own '
            + 'window is only stopped or paused). play = the player in control; simulate = physics and scripts with '
            + 'the Studio camera free; run = keep a running application going (more input, watch, capture); pause; stop (edits '
            + 'made during play are discarded). play/simulate/run last `runSeconds` (or until the last input ends), return '
            + 'early on the first error, and report new log lines and a cursor. `input` drives the player (play only: keys, actions, mouse, gamepad, touch), '
            + '`watch` samples nodes as numbers, so one call is a test: {"action":"play","input":[{"at":0.2,"key":"KeyW",'
            + '"hold":1.5}],"watch":["/Player"],"stopAfter":true}.',
        inputSchema: {
            action: z.enum(['play', 'simulate', 'run', 'pause', 'stop', 'status']),
            runSeconds: z.number().min(0).max(60).optional().describe('How long to run before answering (default 1.5).'),
            input: z.array(inputEvent).max(200).optional(),
            watch: z.array(z.union([ref, z.strictObject({ node: ref, props: z.array(z.string()).min(1).max(8) })])).max(8).optional()
                .describe('Sampled 4x a second: world position, yaw, velocity, grounded, animation state, and props.'),
            capture: playCapture,
            stopAfter: z.boolean().optional().describe('Stop the application before answering.'),
        },
        annotations: WRITE,
    }, { timeoutMs: (/** @type {any} */ a) => 20000 + runLengthSeconds(a) * 1000 + extraMs(a) });

    relay('ui', 'app.ui', {
        title: 'UI',
        description: 'Menus and HUD. tree: each UI element with its text or value, rect @x,y wxh in canvas pixels, and '
            + 'interactive/disabled/focused/hidden; in play also the open screens and the focus. In play: press clicks an element '
            + 'as a player would (a screen covering it takes the click, and is named; value sets a slider or types into a text '
            + 'input, submit presses Enter); navigate plays the UI map keys, e.g. ["down","submit"], and reports the focus.',
        inputSchema: {
            action: z.enum(['tree', 'press', 'navigate']),
            node: ref.optional(),
            value: z.union([z.number(), z.string()]).optional(),
            submit: z.boolean().optional(),
            steps: z.array(z.enum(['up', 'down', 'left', 'right', 'submit', 'cancel'])).min(1).max(20).optional(),
            root: ref.optional().describe('tree: only this subtree.'),
        },
        annotations: WRITE,
    }, { timeoutMs: (/** @type {any} */ a) => 20000 + (a?.steps?.length ?? 0) * 200 });

    relay('workspace', 'workspace', {
        title: 'Scenes and tabs',
        description: 'The project\'s scenes and Studio\'s tabs. listScenes; openScene (clears that tab\'s undo history); '
            + 'newScene (made and opened; dimension "2D" makes a 2D one with a Camera 2D; open:false only makes it); renameScene; setMainScene (where the game starts); '
            + 'duplicateScene; setDimension ("2D"/"3D", of the open scene); openAsset (kind + name in its own tab: in a template '
            + 'or model tab scene_edit edits its nodes); switchTab ("scene" or a tab title); closeTab. Leaving unsaved work '
            + 'needs unsaved: "save" or "discard". Answers with Studio status afterwards.',
        inputSchema: {
            action: z.enum(['listScenes', 'openScene', 'newScene', 'renameScene', 'setMainScene', 'duplicateScene', 'setDimension', 'openAsset', 'switchTab', 'closeTab']),
            scene: z.string().optional().describe('Scene name or id (default: the open scene).'),
            name: z.string().optional().describe('newScene/renameScene: the new name; openAsset: the asset.'),
            kind: assetKind.optional().describe('openAsset: what kind of asset.'),
            tab: z.string().optional().describe('switchTab/closeTab: "scene" or a tab title.'),
            dimension: z.enum(['2D', '3D']).optional(),
            folder: z.string().optional().describe('newScene/duplicateScene: where the scene is filed (default /Scenes).'),
            open: z.boolean().optional(),
            unsaved: z.enum(['save', 'discard']).optional(),
        },
        annotations: WRITE,
    }, { timeoutMs: 90000 });

    relay('history', 'history', {
        title: 'Undo / redo',
        description: 'Undo or redo steps on the active tab\'s history. Each scene_edit call is one step.',
        inputSchema: {
            action: z.enum(['undo', 'redo', 'status']),
            steps: z.number().int().min(1).max(50).optional(),
        },
        annotations: WRITE,
    });

    relay('scene_save', 'scene.save', {
        title: 'Save',
        description: 'Save the active tab (the open scene, or the asset being edited) to the project, like Ctrl+S.',
        inputSchema: {},
        annotations: WRITE,
    }, { timeoutMs: 60000 });

    relay('execute_js', 'execute', {
        title: 'Execute JavaScript in Studio',
        description: 'Escape hatch, for what no other tool does (materials, shaders, effects and brains have theirs): run an async JavaScript '
            + 'function body inside the Studio page. In scope: `cleo` (the whole engine module: Node, Material, Logger, Input...), `engine` (the CleoEngine), '
            + '`scene` (the open scene, or the play scene during Play), `editor` (the Studio context: libraries, the scripts '
            + 'map, actions), `find(ref)` (resolve a node ref), `track(node)` (await it before changing a node, and the change '
            + 'is undoable), `log(...args)`. `return` a JSON-serialisable value. The run is one undo step; adds and removes are '
            + 'always recorded. Plain JavaScript, not TypeScript.',
        inputSchema: {
            code: z.string().min(1).describe('Function body, e.g. `const n = find("/Player"); await track(n); n.setPosition([0, 1, 0]); return n.position;`'),
            timeoutMs: z.number().int().min(100).max(120000).optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    }, { timeoutMs: (/** @type {any} */ a) => (a?.timeoutMs ?? 30000) + 5000 });
    return defs;
}
