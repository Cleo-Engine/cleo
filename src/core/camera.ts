import { mat4, vec3 } from "gl-matrix";
import { enclosingFrustum, lensFrame, focalLengthForFov, type LensGeometry, type LensFrame } from "./physicalCamera";
import type { WideLens } from "./wideProjection";

interface CameraProperties {
    type?: 'perspective' | 'orthographic';
    fov?: number;
    near?: number;
    far?: number;
    left?: number;
    right?: number;
    bottom?: number;
    top?: number;
}

const UP = vec3.fromValues(0, 1, 0);

export class Camera {
    private _type: 'perspective' | 'orthographic';
    private _position: vec3 = vec3.create();
    private _eye: vec3 = vec3.create();
    private _up: vec3 = vec3.clone(UP);
    private _fov: number;
    private _near: number;
    private _far: number;
    private _ratio: number;
    private _left: number;
    private _right: number;
    private _bottom: number;
    private _top: number;

    private _view: mat4 = mat4.create();
    private _projection: mat4 = mat4.create();
    private _viewDirty: boolean = true;
    private _projDirty: boolean = true;
    /** A physical lens (PhysicalCameraNode), or null: see {@link lens}. */
    private _lens: LensGeometry | null = null;
    /** `lensFrame` of the lens at `_frameRatio`, or null when it must be worked out again. */
    private _frame: LensFrame | null = null;
    private _frameRatio: number = NaN;

  /** The field of view viewmodel nodes are drawn at, degrees (0: the camera's own). See Node.viewmodel. */
  public viewmodelFov: number = 0;
  /**
   * For an orthographic camera, how far ahead of it the renderer measures detail from: LOD levels, draw
   * distances, which foliage is admitted and how it dissolves (runtime, not serialized). An orthographic
   * view has no depth on screen, so a camera standing well back from what it frames -- Studio's Top or
   * Front pane -- would otherwise see everything at its coarsest, or culled. 0: from the camera itself.
   * Ignored for a perspective camera.
   */
  public detailDistance: number = 0;
  /**
   * The share of its true distance a viewmodel node is drawn at along each view ray, 0.05..1 (runtime, not
   * serialized). A script lowers it while a wall is close in front, so the weapon stays clear of the wall at
   * the same size on the screen.
   */
  public viewmodelDepth: number = 1;
  /**
   * The render layers this camera draws (src/core/renderLayers.ts), as a bit mask: a node is drawn in its view when
   * the node's `renderLayers` meet it. -1, the default, is every layer. Its inspector row is Renders.
   */
  public renderMask: number = -1;
  /**
   * The render layers whose LIGHTS light this camera's view: a light lights it when the light node's
   * `renderLayers` meet this. -1, the default, is every layer. Its inspector row is Lit by. Of the directional
   * lights it accepts, the view shades and shadows with one, its sun (render/viewSun.ts).
   */
  public lightMask: number = -1;
  /**
   * 0..1, how much of the BAKED lighting this view sees: the light probes' light and reflections, the GI Volumes'
   * and baked lightmaps. Only Default-layer lights bake, so a view lit by other layers (night vision under an IR
   * flood) turns down what the visible lights baked. 1, the default, is all of it.
   */
  public bakedLighting: number = 1;
  /** 0..1, how much of the sky's light (the sky light and the scene's ambient fill) this view sees. 1, the default, is all of it. */
  public skyLighting: number = 1;
  /**
   * A Wide Camera's lens (WideCameraNode), or null for a flat picture. While one is set the picture is joined from up to
   * six views (graphics/render/wideView.ts) and {@link projectionMatrix} is only the view ahead: what turns a point of
   * the picture into a direction, or back, asks core/wideProjection.ts.
   */
  public wide: WideLens | null = null;
  private readonly _viewmodelMatrix: mat4 = mat4.create();

  /**
   * The matrix applied to a viewmodel's VIEW-space position before the projection, or null when
   * viewmodels are drawn as the world is. x and y are scaled by the lens ratio (a narrower lens magnifies
   * about the axis), and all three by the depth share. NDC x/y depend only on the lens ratio (the share
   * cancels in the divide by w); NDC depth is that of the nearer point.
   */
  public get viewmodelMatrix(): mat4 | null {
    if (this._type !== 'perspective') return null;
    const k = Math.min(1, Math.max(0.05, this.viewmodelDepth));
    const f = this.viewmodelFov > 0 ? Math.tan(this.fov * Math.PI / 360) / Math.tan(this.viewmodelFov * Math.PI / 360) : 1;
    if (f === 1 && k === 1) return null;
    const m = this._viewmodelMatrix;
    mat4.identity(m);
    m[0] = f * k; m[5] = f * k; m[10] = k;
    return m;
  }

    constructor(properties: CameraProperties = {}) {
        this._type = properties.type || 'perspective';
        this._fov = properties.fov || 60;
        this._near = properties.near || 0.1;
        this._far = properties.far || 100;
        this._left = properties.left || -1;
        this._right = properties.right || 1;
        this._bottom = properties.bottom || -1;
        this._top = properties.top || 1;
        this._ratio = 1;
    }

    public resize(width: number, height: number) {
        const ratio = width / height;
        if (ratio !== this._ratio) {
            this._ratio = ratio;
            this._projDirty = true;
        }
    }

    /** A camera with a {@link lens} is perspective, whatever was set: a lens has no orthographic projection. */
    public get type(): 'perspective' | 'orthographic' { return this._lens ? 'perspective' : this._type; }
    public set type(value: 'perspective' | 'orthographic') { if (value !== this._type) { this._type = value; this._projDirty = true; } }
    // Setters copy into the internal vectors; the camera never aliases a caller's vector.
    public get position(): vec3 { return this._position; }
    public set position(value: vec3) { vec3.copy(this._position, value); this._viewDirty = true; }
    public get eye(): vec3 { return this._eye; }
    public set eye(value: vec3) { vec3.copy(this._eye, value); this._viewDirty = true; }
    // Defaults to world up; cube-map capture must set it explicitly for the +Y / -Y faces.
    public get up(): vec3 { return this._up; }
    public set up(value: vec3) { vec3.copy(this._up, value); this._viewDirty = true; }
    /**
     * The vertical field of view, degrees. With a {@link lens} it is the lens's, at the current {@link ratio}, and
     * setting it ZOOMS the lens (sets the focal length that gives it): a camera rig's FOV and a sequence's FOV
     * curve then drive a physical camera as they drive any other.
     */
    public get fov(): number { return this._lens ? this._lensFrame()!.fovY : this._fov; }
    public set fov(value: number) {
        if (this._lens) {
            if (!Number.isFinite(value)) return;
            this.setLens({ focalLength: focalLengthForFov(value, this._lens, this._ratio) });
            return;
        }
        if (value !== this._fov) { this._fov = value; this._projDirty = true; }
    }

    /**
     * The physical lens this camera is framed by (PhysicalCameraNode), or null for a camera framed by its
     * {@link fov}. A copy: change it with {@link setLens}. While a lens is set the projection is perspective,
     * its angle of view comes from the focal length and the sensor fitted to the screen's shape, and the lens's
     * shift moves the frustum off-axis (see {@link projectionShift}).
     */
    public get lens(): Readonly<LensGeometry> | null { return this._lens ? { ...this._lens } : null; }
    public set lens(value: LensGeometry | null) {
        this._lens = value ? { ...value } : null;
        this._frame = null;
        this._projDirty = true;
    }
    /** Change some of the lens's values; a no-op on a camera with no lens. */
    public setLens(changes: Partial<LensGeometry>): void {
        if (!this._lens) return;
        let changed = false;
        for (const key of Object.keys(changes) as (keyof LensGeometry)[]) {
            const v = changes[key];
            if (v === undefined || v === this._lens[key]) continue;
            (this._lens as any)[key] = v;
            changed = true;
        }
        if (!changed) return;
        this._frame = null;
        this._projDirty = true;
    }
    /** What the lens frames at the current ratio (film size, angles of view, shift in NDC), or null with no lens. */
    public get lensFrame(): Readonly<LensFrame> | null { return this._lensFrame(); }
    private _lensFrame(): LensFrame | null {
        if (!this._lens) return null;
        if (!this._frame || this._frameRatio !== this._ratio) {
            this._frame = lensFrame(this._lens, this._ratio);
            this._frameRatio = this._ratio;
        }
        return this._frame;
    }

    /**
     * How far a lens shift moves the frustum, in NDC: the projection's m[8] and m[9]. A point on the view axis is
     * drawn at NDC (-x, -y). [0, 0] for a camera with no lens, or no shift. Anything that builds a frustum from
     * {@link fov} and {@link ratio} instead of from the projection matrix must offset it by this.
     */
    public get projectionShift(): [number, number] {
        const f = this._lensFrame();
        return f ? [f.shiftNdcX, f.shiftNdcY] : [0, 0];
    }
    /**
     * The vertical FOV (degrees) and aspect of the smallest CENTRED frustum that holds the shifted one: for what
     * fits a symmetric frustum round the view (shadow cascades). {@link fov} and {@link ratio} with no shift.
     */
    public get enclosingFov(): number {
        const [sx, sy] = this.projectionShift;
        return enclosingFrustum(this.fov, this._ratio, sx, sy).fovY;
    }
    public get enclosingRatio(): number {
        const [sx, sy] = this.projectionShift;
        return enclosingFrustum(this.fov, this._ratio, sx, sy).aspect;
    }
    public get near(): number { return this._near; }
    public set near(value: number) { if (value !== this._near) { this._near = value; this._projDirty = true; } }
    public get far(): number { return this._far; }
    public set far(value: number) { if (value !== this._far) { this._far = value; this._projDirty = true; } }
    /**
     * Viewport aspect (width / height), set by {@link resize}. Anything that UNPROJECTS must apply the
     * same scaling `projectionMatrix` does: an orthographic camera scales `left`/`right` by this and
     * leaves `top`/`bottom` alone (see {@link Raycaster.screenToRay}).
     */
    public get ratio(): number { return this._ratio; }
    public get left(): number { return this._left; }
    public set left(value: number) { if (value !== this._left) { this._left = value; this._projDirty = true; } }
    public get right(): number { return this._right; }
    public set right(value: number) { if (value !== this._right) { this._right = value; this._projDirty = true; } }
    public get bottom(): number { return this._bottom; }
    public set bottom(value: number) { if (value !== this._bottom) { this._bottom = value; this._projDirty = true; } }
    public get top(): number { return this._top; }
    public set top(value: number) { if (value !== this._top) { this._top = value; this._projDirty = true; } }

    public get viewMatrix(): mat4 {
        if (this._viewDirty) {
            mat4.lookAt(this._view, this._position, this._eye, this._up);
            this._viewDirty = false;
        }
        return this._view;
    }

    public get projectionMatrix(): mat4 {
        if (this._projDirty) {
            if (this._lens) {
                const f = this._lensFrame()!;
                mat4.perspective(this._projection, f.fovY * Math.PI / 180, this._ratio, this._near, this._far);
                // The shift: x' = P00 x + sx z, so with w = -z a point on the axis lands at NDC -sx.
                this._projection[8] = f.shiftNdcX;
                this._projection[9] = f.shiftNdcY;
            } else if (this._type === 'perspective')
                mat4.perspective(this._projection, this._fov * Math.PI / 180, this._ratio, this._near, this._far);
            else
                mat4.ortho(this._projection, this._left * this._ratio, this._right * this._ratio, this._bottom, this._top, this._near, this._far);
            this._projDirty = false;
        }
        return this._projection;
    }

}