/** The WebGL2 context, as a live binding. Assigned once by the renderer at boot. */
export let gl: WebGL2RenderingContext;

/** Called once by the renderer when it acquires the context from its canvas. */
export function setGLContext(context: WebGL2RenderingContext): void { gl = context; }

/** @internal Drop the reference to the canvas along with its context. */
export function releaseGLContext(canvas: HTMLCanvasElement | OffscreenCanvas): void {
    if (gl?.canvas === canvas) gl = undefined!;
}
