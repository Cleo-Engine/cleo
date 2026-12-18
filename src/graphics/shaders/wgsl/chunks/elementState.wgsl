// An Element Model batch's per-vertex element look (graphics/elementStates.ts): rgb its colour, a its flags.
// Compiled into the element variants only (CLEO_ELEMENT): 1 keeps the solid elements (the G-buffer, shadows, glass),
// 2 the ghosts (the ghost pass). A vertex of an element the pass does not keep is sent outside the clip volume, so
// all three of a triangle's are and it is never rasterized: one draw a batch, whatever its elements look like.
//
// The flag values must equal elementStates.ts.

#if CLEO_ELEMENT == 2
const ELEMENT_MODE: u32 = 2u;
#else
const ELEMENT_MODE: u32 = 1u;
#endif

const ELEMENT_HIDDEN: u32 = 1u;
const ELEMENT_GHOST: u32 = 2u;
const ELEMENT_HIGHLIGHT: u32 = 4u;
/** What a highlighted element glows with (elementModelNode.ts HIGHLIGHT_EMISSIVE). */
const ELEMENT_HIGHLIGHT_EMISSIVE: vec3<f32> = vec3<f32>(0.9, 0.55, 0.1);

fn elementFlags(state: vec4<f32>) -> u32 { return u32(state.a * 255.0 + 0.5); }

/** Whether this pass draws an element with `state`: `mode` 1 the solid ones, 2 the ghosts. */
fn elementKept(state: vec4<f32>, mode: u32) -> bool {
    let flags = elementFlags(state);
    if ((flags & ELEMENT_HIDDEN) != 0u && (flags & ELEMENT_GHOST) == 0u) { return false; }
    let ghost = (flags & ELEMENT_GHOST) != 0u;
    return select(!ghost, ghost, mode == 2u);
}

/** A clip position no triangle reaches the screen from. */
const ELEMENT_CULLED: vec4<f32> = vec4<f32>(2.0, 2.0, 2.0, 1.0);
