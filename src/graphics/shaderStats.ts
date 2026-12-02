// Shader program build times, one record per program, kept for the whole session (never reset per
// frame, unlike renderStats). Written by WebGL2Device.createShaderProgram, which is the one place that
// sees both a program's label and its compile + link. Read by tooling, e.g. a published player's
// startup profile, to name which programs a slow first launch is spent on.

export interface ShaderBuildRecord {
    /** The descriptor label: a `programTable` name, a custom material key, `particleSim#…`, … */
    label: string;
    /**
     * Submit to usable: compile + link + reflection (+ `gl.finish()` when {@link shaderStats.syncEach}).
     * A program prefetched in parallel spent most of this on driver threads alongside others, so these
     * overlap and do not sum to wall time; see {@link shaderStats.wallMs}.
     */
    ms: number;
    /** Time the caller was blocked finishing it (status checks + reflection). Equals `ms` when serial. */
    finishMs?: number;
    /** Built from a parallel prefetch. */
    parallel?: boolean;
    /** performance.now() when a completion poll first saw it done (prefetched programs only). */
    readyAt?: number;
    /** GLSL source lengths, in characters. */
    vsChars: number;
    fsChars: number;
    /** `init` while the renderer builds its program table; `lazy` for a program built on first use. */
    phase: 'init' | 'lazy';
    /** performance.now() when the build started. */
    at: number;
}

/**
 * One render pipeline built (render/pipelineCache.ts). On WebGPU creating a pipeline is when its shaders
 * really compile, in the GPU process: a pipeline built OFF the main thread (`async`, `warm`) is timed from
 * its request to the moment it was ready, queueing behind other builds included, which is what a draw
 * waiting for it saw. One built AT ONCE (`sync`) records only the JS call, which returns before the GPU
 * process compiles (it is the window that freezes after): its count and name are the measure, not its ms.
 */
export interface PipelineBuildRecord {
    program: string;
    builtFor: string | null;
    mode: 'sync' | 'async' | 'warm';
    ms: number;
    /** performance.now() when it was asked for. */
    at: number;
}

const records: ShaderBuildRecord[] = [];
const pipelines: PipelineBuildRecord[] = [];
/** The most pipeline records kept: a session that builds more keeps its first ones (the startup's). */
const PIPELINE_RECORDS_CAP = 4096;

export const shaderStats = {
    records,

    /** Set by the renderer around its eager program-table build. */
    phase: 'lazy' as 'init' | 'lazy',

    /**
     * Diagnostic: `gl.finish()` after each build, inside the timed span. The status checks already wait
     * for the driver's compile and link, but a GPU process can still have work for the program queued
     * behind them; finishing charges it to this program instead of to whatever call next syncs.
     */
    syncEach: false,

    /**
     * Every program builds before the frame that needs it, blocking: no background compile and no
     * stand-in (an uber program, or a custom material's skipped draws). Set for a movie render
     * (Renderer.beginMovie), where a frame may take as long as it likes but must show the real thing.
     */
    blockingCompiles: false,

    record(rec: ShaderBuildRecord): void {
        records.push(rec);
    },

    /** Render pipelines built, in order (see {@link PipelineBuildRecord}). */
    pipelines,

    /** The renderer's boot build of its program table: how many it built and how long it took. Null before. */
    boot: null as { programs: number; ms: number } | null,

    recordPipeline(rec: PipelineBuildRecord): void {
        if (pipelines.length < PIPELINE_RECORDS_CAP) pipelines.push(rec);
    },

    /** Pipelines built since `sinceAt` (performance.now()), slowest first. */
    slowestPipelines(count = Infinity, sinceAt = -Infinity): PipelineBuildRecord[] {
        return pipelines.filter(r => r.at >= sinceAt).sort((a, b) => b.ms - a.ms).slice(0, count);
    },

    /** Records, slowest first. */
    slowest(count = Infinity): ShaderBuildRecord[] {
        return records.slice().sort((a, b) => b.ms - a.ms).slice(0, count);
    },

    /** First submit to last completion, optionally for one phase: what a batch actually cost. */
    wallMs(phase?: 'init' | 'lazy'): number {
        const rs = records.filter(r => !phase || r.phase === phase);
        if (rs.length === 0) return 0;
        return Math.max(...rs.map(r => r.at + r.ms)) - Math.min(...rs.map(r => r.at));
    },

    /** Summed build time, optionally for one phase. Overlapping builds count in full. */
    totalMs(phase?: 'init' | 'lazy'): number {
        return records.reduce((sum, r) => (!phase || r.phase === phase ? sum + r.ms : sum), 0);
    },
};
