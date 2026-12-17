/**
 * Where the sky's per-pixel sun disc stops: the view direction's y below which the atmosphere bake's viewer, 1 m above
 * the planet, sees ground (`viewHitsGround` in skyAtmosphere.wgsl). The sky (render/sky.ts) and the volumetric clouds
 * (render/clouds.ts) both stop the disc here. Never below the horizon of a tiny planet.
 */
export function sunDiscHorizonY(planetRadius: number): number {
    const r = Math.max(planetRadius, 1);
    return -Math.sqrt(2 * r + 1) / (r + 1);
}
