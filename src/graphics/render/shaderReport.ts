// The one log line Renderer.prepareShaders writes when a scene's shaders are in: how long it took, what it
// built, how long the window was frozen, and which builds were the slowest. Pure, so its wording is tested.
//
// On WebGPU a pipeline built at once returns to JavaScript before the GPU process compiles it, and the window
// freezes AFTER the call: its own time says nothing. The frames the sweep waited on say it instead (`stalledMs`:
// gaps over 100 ms between frames), and the pipelines built off the main thread are timed from request to ready.

/** A build named in the report, slowest first. */
export interface ShaderReportBuild {
    readonly name: string;
    readonly ms: number;
}

export interface ShaderReport {
    /** 'webgpu' or 'webgl2'. */
    readonly backend: string;
    /** The whole wait, in seconds. */
    readonly seconds: number;
    /** Builds that finished while it waited (background programs, pipelines off the main thread, the warm-up). */
    readonly built: number;
    /** Still building when it stopped early. */
    readonly remaining: number;
    readonly timedOut: boolean;
    /** Pipelines made while it waited: at once, off the main thread, and from recorded recipes (a published application's). */
    readonly pipelines: { readonly sync: number; readonly async: number; readonly warm: number };
    /** Frames held up past 100 ms while it waited: their sum and the longest, in ms. */
    readonly stalledMs: number;
    readonly longestStallMs: number;
    /** The switchable effects it prepared whatever their settings; null when it prepared every one. */
    readonly effects: readonly string[] | null;
    /** Copies of what the scene can spawn that were drawn with it, and the scene's custom materials. */
    readonly spawnables: number;
    readonly customs: number;
    /** The slowest builds: pipelines off the main thread on WebGPU, programs on WebGL2. */
    readonly slowest: readonly ShaderReportBuild[];
    /** Programs the engine built at boot, reported with the first scene only. */
    readonly boot?: { readonly programs: number; readonly ms: number } | null;
    /** A warm-up of recorded recipes that ran with it (a published application's `config.graphics.pipelines`). */
    readonly warm?: { readonly recipes: number; readonly warmed: number; readonly ms: number } | null;
}

function secs(ms: number): string {
    return `${(ms / 1000).toFixed(1)} s`;
}

/** `[shaders] scene ready in 14.2 s (WebGPU): 96 pipelines (81 off the main thread, 15 at once), …`. */
export function formatShaderReport(r: ShaderReport): string {
    const api = r.backend === 'webgpu' ? 'WebGPU' : r.backend === 'webgl2' ? 'WebGL 2' : r.backend;
    const head = r.timedOut
        ? `[shaders] gave up waiting after ${r.seconds.toFixed(1)} s (${api}), ${r.remaining} still building`
        : `[shaders] scene ready in ${r.seconds.toFixed(1)} s (${api})`;
    const parts: string[] = [];
    const { sync, async, warm } = r.pipelines;
    const total = sync + async + warm;
    if (total > 0) {
        const how = [async ? `${async} off the main thread` : '', sync ? `${sync} at once` : '',
                     warm ? `${warm} from recorded recipes` : ''].filter(Boolean).join(', ');
        parts.push(`${total} pipeline${total === 1 ? '' : 's'} (${how})`);
    }
    if (r.built > 0) parts.push(`${r.built} background build${r.built === 1 ? '' : 's'}`);
    if (r.stalledMs > 0) parts.push(`frames held up ${secs(r.stalledMs)} (longest ${secs(r.longestStallMs)})`);
    parts.push(r.effects === null ? 'every switchable effect prepared'
        : r.effects.length ? `effects prepared: ${r.effects.join(', ')}` : 'no switchable effect prepared');
    if (r.spawnables) parts.push(`${r.spawnables} it can spawn`);
    if (r.customs) parts.push(`${r.customs} custom material${r.customs === 1 ? '' : 's'}`);
    if (r.slowest.length) parts.push(`slowest: ${r.slowest.map(b => `${b.name} ${secs(b.ms)}`).join(', ')}`);
    if (r.warm) parts.push(`warm-up ${r.warm.warmed}/${r.warm.recipes} recipes in ${secs(r.warm.ms)}`);
    if (r.boot) parts.push(`engine programs ${r.boot.programs} in ${secs(r.boot.ms)}`);
    return `${head}: ${parts.join(' · ')}`;
}
